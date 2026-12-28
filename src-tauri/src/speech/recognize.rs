//! Turns recorded speech into text with a downloaded model. The model stays loaded between the
//! pieces of a dictation and is dropped a few minutes after the last one: it takes up to a
//! gigabyte of memory.

use super::catalog::{Family, Model};
use super::{SpeechError, is_downloaded};
use sherpa_onnx::{OfflineRecognizer, OfflineRecognizerConfig};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// How long an unused model stays in memory.
const KEEP: Duration = Duration::from_secs(5 * 60);

/// Quieter than this all along (RMS of a tenth of a second) is silence: Whisper makes up words for it.
const SILENCE: f32 = 0.002;

/// The model in memory.
struct Loaded {
    id: &'static str,
    language: &'static str,
    recognizer: OfflineRecognizer,
    used: Instant,
}

/// The recognizer: one model at a time, one piece of speech at a time.
#[derive(Clone, Default)]
pub struct Recognizer(Arc<Mutex<Option<Loaded>>>);

impl Recognizer {
    fn lock(&self) -> MutexGuard<'_, Option<Loaded>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Loads `model`, unless it is loaded already. Takes a second or more: not for async threads.
    pub fn load(
        &self,
        root: &Path,
        model: &'static Model,
        language: &'static str,
    ) -> Result<(), SpeechError> {
        self.with(root, model, language, |_| ())
            .map(|()| self.drop_later())
    }

    /// What is said in `samples` (mono, -1 to 1, `rate` per second). Not for async threads.
    pub fn transcribe(
        &self,
        root: &Path,
        model: &'static Model,
        language: &'static str,
        rate: u32,
        samples: &[f32],
    ) -> Result<String, SpeechError> {
        if is_silent(samples, rate) {
            return Ok(String::new());
        }
        // Without a pause after it, Whisper can leave out the last word.
        let mut heard = samples.to_vec();
        heard.resize(samples.len() + rate as usize / 2, 0.0);
        let text = self.with(root, model, language, |r| {
            let stream = r.create_stream();
            // sherpa-onnx resamples to the model's 16 kHz itself.
            stream.accept_waveform(rate as i32, &heard);
            r.decode(&stream);
            stream.get_result().map(|r| r.text.trim().to_string())
        })?;
        self.drop_later();
        text.ok_or_else(|| SpeechError::Failed("no result".into()))
    }

    /// Forgets the loaded model.
    pub fn unload(&self) {
        *self.lock() = None;
    }

    /// Runs `f` with `model` loaded for `language` (`""`: it finds out).
    fn with<T>(
        &self,
        root: &Path,
        model: &'static Model,
        language: &'static str,
        f: impl FnOnce(&OfflineRecognizer) -> T,
    ) -> Result<T, SpeechError> {
        let mut slot = self.lock();
        if slot
            .as_ref()
            .is_none_or(|l| (l.id, l.language) != (model.id, language))
        {
            // The library can end the whole app over a missing file, so look first.
            if !is_downloaded(root, model) {
                return Err(SpeechError::NotDownloaded);
            }
            *slot = None;
            let recognizer =
                OfflineRecognizer::create(&config(&root.join(model.id), model, language))
                    .ok_or_else(|| SpeechError::Failed(format!("could not load {}", model.id)))?;
            *slot = Some(Loaded {
                id: model.id,
                language,
                recognizer,
                used: Instant::now(),
            });
        }
        let Some(loaded) = slot.as_mut() else {
            return Err(SpeechError::NotDownloaded);
        };
        let out = f(&loaded.recognizer);
        loaded.used = Instant::now();
        Ok(out)
    }

    /// Drops the model once it has not been used for a while.
    fn drop_later(&self) {
        let this = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(KEEP);
            let mut slot = this.lock();
            if slot.as_ref().is_some_and(|l| l.used.elapsed() >= KEEP) {
                *slot = None;
            }
        });
    }
}

/// How sherpa-onnx loads `model` from `dir`.
fn config(dir: &Path, model: &Model, language: &str) -> OfflineRecognizerConfig {
    let path = |i: usize| Some(dir.join(model.files[i].name).to_string_lossy().into_owned());
    let mut c = OfflineRecognizerConfig::default();
    let m = &mut c.model_config;
    match model.family {
        Family::Parakeet => {
            m.transducer.encoder = path(0);
            m.transducer.decoder = path(1);
            m.transducer.joiner = path(2);
            m.model_type = Some("nemo_transducer".into());
        }
        Family::Whisper => {
            m.whisper.encoder = path(0);
            m.whisper.decoder = path(1);
            // Without one, Whisper hears which it is.
            m.whisper.language = (!language.is_empty()).then(|| language.into());
            m.whisper.task = Some("transcribe".into());
            m.whisper.tail_paddings = -1;
        }
    }
    m.tokens = path(model.files.len() - 1);
    m.provider = Some("cpu".into());
    // Half the cores, so the agents keep theirs.
    let cores = std::thread::available_parallelism().map_or(2, |n| n.get());
    m.num_threads = (cores / 2).clamp(1, 4) as i32;
    c
}

/// True when no tenth of a second is louder than silence.
fn is_silent(samples: &[f32], rate: u32) -> bool {
    samples
        .chunks((rate as usize / 10).max(1))
        .all(|w| (w.iter().map(|s| s * s).sum::<f32>() / w.len() as f32).sqrt() < SILENCE)
}

/// The samples of 16-bit little-endian PCM, from -1 to 1.
pub fn samples(pcm: &[u8]) -> Vec<f32> {
    pcm.as_chunks::<2>()
        .0
        .iter()
        .map(|b| f32::from(i16::from_le_bytes(*b)) / 32768.0)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::speech::catalog::{MODELS, find, language};

    /// PCM bytes become samples between -1 and 1; an odd last byte is left out.
    #[test]
    fn reads_pcm() {
        assert_eq!(samples(&[0, 0, 0, 0x40, 0, 0x80, 7]), vec![0.0, 0.5, -1.0]);
    }

    /// Silence gives no text without loading anything; speech without a model says so.
    #[test]
    fn silence_is_no_words_and_a_missing_model_is_said() {
        let root = tempfile::tempdir().unwrap();
        let model = find("whisper-tiny").unwrap();
        let r = Recognizer::default();
        assert_eq!(
            r.transcribe(root.path(), model, "", 48_000, &[0.0005; 48_000])
                .unwrap(),
            ""
        );
        let e = r
            .transcribe(root.path(), model, "", 48_000, &[0.2; 48_000])
            .unwrap_err();
        assert!(matches!(e, SpeechError::NotDownloaded));
    }

    /// Each model is loaded from its own files, the tokens last.
    #[test]
    fn each_family_gets_its_files() {
        for m in MODELS {
            let c = config(Path::new("/m"), m, "es").model_config;
            assert!(c.tokens.unwrap().ends_with("tokens.txt"));
            assert_eq!(c.transducer.joiner.is_some(), m.family == Family::Parakeet);
            assert_eq!(c.whisper.encoder.is_some(), m.family == Family::Whisper);
            assert_eq!(c.whisper.language.is_some(), m.family == Family::Whisper);
        }
        let c = config(Path::new("/m"), find("whisper-tiny").unwrap(), "");
        assert_eq!(c.model_config.whisper.language, None);
        // The library could end the app over one it doesn't know.
        assert_eq!(["es", "xx", ""].map(language), ["es", "", ""]);
    }
}
