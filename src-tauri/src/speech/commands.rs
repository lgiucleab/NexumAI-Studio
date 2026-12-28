//! The Tauri commands of dictation: the models (list, download, stop, delete) and speech to text.

use super::recognize::{Recognizer, samples};
use super::{SpeechError, catalog, delete, download, is_downloaded, root};
use crate::commands::{ApiError, AppState};
use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use tauri::State;
use tauri::ipc::Channel;
use tokio::sync::oneshot;

/// A model as Settings shows it.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct SpeechModel {
    /// Its id; the name and description are `speech.models.<id>` texts.
    pub id: String,
    /// The size of the download.
    pub bytes: u64,
    pub downloaded: bool,
    /// The languages it can be told to hear; empty for one that always finds out by itself.
    pub languages: Vec<String>,
}

/// The loaded model and the running downloads.
#[derive(Default)]
pub struct SpeechState {
    recognizer: Recognizer,
    /// Model id → what stops its download.
    downloads: Mutex<HashMap<&'static str, oneshot::Sender<()>>>,
}

impl SpeechState {
    fn downloads(&self) -> std::sync::MutexGuard<'_, HashMap<&'static str, oneshot::Sender<()>>> {
        self.downloads
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

/// The model called `id`.
fn model(id: &str) -> Result<&'static catalog::Model, SpeechError> {
    catalog::find(id).ok_or(SpeechError::NotDownloaded)
}

/// The models on offer, and which are here.
#[tauri::command]
pub fn speech_models(state: State<'_, AppState>) -> Result<Vec<SpeechModel>, ApiError> {
    let root = root(&state.ready()?.data_dir);
    Ok(catalog::MODELS
        .iter()
        .map(|m| SpeechModel {
            id: m.id.into(),
            bytes: m.bytes(),
            downloaded: is_downloaded(&root, m),
            languages: match m.family {
                catalog::Family::Whisper => {
                    catalog::LANGUAGES.iter().map(|l| l.to_string()).collect()
                }
                catalog::Family::Parakeet => Vec::new(),
            },
        })
        .collect())
}

/// Downloads a model, telling `on_progress` the bytes so far. False when `speech_stop` ended it.
#[tauri::command]
pub async fn speech_download(
    state: State<'_, AppState>,
    speech: State<'_, SpeechState>,
    id: String,
    on_progress: Channel<f64>,
) -> Result<bool, ApiError> {
    let model = model(&id)?;
    let root = root(&state.ready()?.data_dir);
    let (stop, stopped) = oneshot::channel();
    {
        let mut running = speech.downloads();
        if running.contains_key(model.id) {
            return Err(SpeechError::Download("already running".into()).into());
        }
        running.insert(model.id, stop);
    }
    let last = Mutex::new(0);
    let tell = |bytes: u64| {
        // About a hundred steps, not one per packet.
        let mut last = last.lock().unwrap_or_else(PoisonError::into_inner);
        if bytes >= *last + model.bytes() / 100 || bytes == model.bytes() {
            *last = bytes;
            let _ = on_progress.send(bytes as f64);
        }
    };
    let fetched = async {
        let client = download::client()?;
        download::fetch(&client, download::HOST, &root, model, tell).await
    };
    let result = tokio::select! {
        r = fetched => r.map(|()| true),
        _ = stopped => Ok(false),
    };
    speech.downloads().remove(model.id);
    if matches!(result, Ok(false)) {
        // Stopped by the user: nothing of it stays.
        let _ = std::fs::remove_dir_all(download::partial(&root, model));
    }
    Ok(result?)
}

/// Stops a model's download.
#[tauri::command]
pub fn speech_stop(speech: State<'_, SpeechState>, id: String) {
    if let Some((_, stop)) = speech.downloads().remove_entry(id.as_str()) {
        let _ = stop.send(());
    }
}

/// Deletes a model.
#[tauri::command]
pub fn speech_delete(
    state: State<'_, AppState>,
    speech: State<'_, SpeechState>,
    id: String,
) -> Result<(), ApiError> {
    let model = model(&id)?;
    speech.recognizer.unload();
    delete(&root(&state.ready()?.data_dir), model).map_err(SpeechError::Io)?;
    Ok(())
}

/// Loads a model while the user starts talking, so the words come sooner.
#[tauri::command]
pub async fn speech_load(
    state: State<'_, AppState>,
    speech: State<'_, SpeechState>,
    id: String,
    language: String,
) -> Result<(), ApiError> {
    let (model, root) = (model(&id)?, root(&state.ready()?.data_dir));
    let recognizer = speech.recognizer.clone();
    off_thread(move || recognizer.load(&root, model, catalog::language(&language))).await
}

/// The words in a piece of speech in `language` (`""`: the model finds out): base64 of mono 16-bit PCM at `rate`. The audio is not kept.
#[tauri::command]
pub async fn speech_transcribe(
    state: State<'_, AppState>,
    speech: State<'_, SpeechState>,
    id: String,
    language: String,
    rate: u32,
    audio: String,
) -> Result<String, ApiError> {
    let (model, root) = (model(&id)?, root(&state.ready()?.data_dir));
    let recognizer = speech.recognizer.clone();
    let language = catalog::language(&language);
    off_thread(move || {
        let pcm = base64::engine::general_purpose::STANDARD
            .decode(audio)
            .map_err(|e| SpeechError::Failed(e.to_string()))?;
        // What sound cards use; the library does not check.
        if !(8_000..=384_000).contains(&rate) {
            return Err(SpeechError::Failed(format!("sample rate {rate}")));
        }
        recognizer.transcribe(&root, model, language, rate, &samples(&pcm))
    })
    .await
}

/// Runs slow work away from the async threads.
async fn off_thread<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, SpeechError> + Send + 'static,
) -> Result<T, ApiError> {
    Ok(tokio::task::spawn_blocking(work)
        .await
        .map_err(|e| SpeechError::Failed(e.to_string()))??)
}
