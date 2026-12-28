//! Live check of dictation: downloads Whisper tiny (104 MB) into `NEXUM_SPEECH_DIR` unless it is
//! there, and prints what it hears in each 16-bit mono WAV file of that folder.

use nexum_lib::speech::{catalog, download, is_downloaded, recognize};
use std::time::Instant;

/// Needs the network, and WAV files with a plain 44-byte or longer header.
#[tokio::test]
#[ignore = "downloads a speech model"]
async fn spike_speech_hears_words() {
    let dir = std::path::PathBuf::from(std::env::var("NEXUM_SPEECH_DIR").unwrap());
    let model = catalog::find("whisper-tiny").unwrap();
    if !is_downloaded(&dir, model) {
        let start = Instant::now();
        let client = download::client().unwrap();
        download::fetch(&client, download::HOST, &dir, model, |_| {})
            .await
            .unwrap();
        println!("downloaded in {:?}", start.elapsed());
    }
    let recognizer = recognize::Recognizer::default();
    let mut heard = 0;
    for file in std::fs::read_dir(&dir).unwrap() {
        let path = file.unwrap().path();
        if path.extension().is_none_or(|e| e != "wav") {
            continue;
        }
        let wav = std::fs::read(&path).unwrap();
        let rate = u32::from_le_bytes(wav[24..28].try_into().unwrap());
        let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
        let samples = recognize::samples(&wav[data..]);
        let start = Instant::now();
        let text = recognizer
            .transcribe(&dir, model, "", rate, &samples)
            .unwrap();
        println!(
            "{}: {:.1} s of sound in {:?}: {text:?}",
            path.file_name().unwrap().to_string_lossy(),
            samples.len() as f32 / rate as f32,
            start.elapsed()
        );
        heard += usize::from(!text.is_empty());
    }
    assert!(heard > 0, "no words heard");
}
