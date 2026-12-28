//! The speech models Nexum offers: open models converted for sherpa-onnx, on Hugging Face. Each
//! file is pinned by revision, size and SHA-256, so what runs is exactly what was reviewed.
//! The Parakeet list is ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

/// One file of a model.
pub struct ModelFile {
    pub name: &'static str,
    pub bytes: u64,
    /// Lower-case hex.
    pub sha256: &'static str,
}

/// Which kind of model it is, so which files it is loaded from.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Family {
    /// NVIDIA's Parakeet (a NeMo transducer).
    Parakeet,
    /// OpenAI's Whisper; hears at most 30 seconds at once.
    Whisper,
}

/// A model on offer.
pub struct Model {
    /// Its id, also its folder's name.
    pub id: &'static str,
    pub family: Family,
    /// The Hugging Face repository.
    pub repo: &'static str,
    /// The commit the files are taken from.
    pub revision: &'static str,
    /// Encoder, decoder, (joiner,) tokens.
    pub files: &'static [ModelFile],
}

impl Model {
    /// All its files together.
    pub fn bytes(&self) -> u64 {
        self.files.iter().map(|f| f.bytes).sum()
    }
}

/// The languages Whisper hears well (those OpenAI lists), as it calls them.
pub const LANGUAGES: &[&str] = &[
    "af", "ar", "hy", "az", "be", "bs", "bg", "ca", "zh", "hr", "cs", "da", "nl", "en", "et", "fi",
    "fr", "gl", "de", "el", "he", "hi", "hu", "is", "id", "it", "ja", "kn", "kk", "ko", "lv", "lt",
    "mk", "ms", "mr", "mi", "ne", "no", "fa", "pl", "pt", "ro", "ru", "sr", "sk", "sl", "es", "sw",
    "sv", "tl", "ta", "th", "tr", "uk", "ur", "vi", "cy",
];

/// The language called `code`; `""`, for the model to hear it, when Whisper has none.
pub fn language(code: &str) -> &'static str {
    LANGUAGES
        .iter()
        .find(|l| **l == code)
        .copied()
        .unwrap_or("")
}

/// Every model, the recommended one first.
pub const MODELS: &[Model] = &[
    // CC-BY-4.0, NVIDIA: credited in the README.
    Model {
        id: "parakeet-v3",
        family: Family::Parakeet,
        repo: "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8",
        revision: "2bda32ec70b097a55adaa07d9a7173915b43cc78",
        files: &[
            ModelFile {
                name: "encoder.int8.onnx",
                bytes: 652_184_281,
                sha256: "acfc2b4456377e15d04f0243af540b7fe7c992f8d898d751cf134c3a55fd2247",
            },
            ModelFile {
                name: "decoder.int8.onnx",
                bytes: 11_845_275,
                sha256: "179e50c43d1a9de79c8a24149a2f9bac6eb5981823f2a2ed88d655b24248db4e",
            },
            ModelFile {
                name: "joiner.int8.onnx",
                bytes: 6_355_277,
                sha256: "3164c13fc2821009440d20fcb5fdc78bff28b4db2f8d0f0b329101719c0948b3",
            },
            ModelFile {
                name: "tokens.txt",
                bytes: 93_939,
                sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
            },
        ],
    },
    Model {
        id: "whisper-small",
        family: Family::Whisper,
        repo: "csukuangfj/sherpa-onnx-whisper-small",
        revision: "8f3c18b358db4d1f2fc1eae49d75cd20989e4309",
        files: &[
            ModelFile {
                name: "small-encoder.int8.onnx",
                bytes: 112_442_483,
                sha256: "4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9",
            },
            ModelFile {
                name: "small-decoder.int8.onnx",
                bytes: 262_226_114,
                sha256: "acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee",
            },
            ModelFile {
                name: "small-tokens.txt",
                bytes: 816_730,
                sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126",
            },
        ],
    },
    Model {
        id: "whisper-tiny",
        family: Family::Whisper,
        repo: "csukuangfj/sherpa-onnx-whisper-tiny",
        revision: "65176e2deb88badc814a94058666cadccc29b61c",
        files: &[
            ModelFile {
                name: "tiny-encoder.int8.onnx",
                bytes: 12_937_772,
                sha256: "d24fb083ae3b1041fc24e97971d60e280c9342201fbb67b0ab428a8b4a51a434",
            },
            ModelFile {
                name: "tiny-decoder.int8.onnx",
                bytes: 89_855_401,
                sha256: "d2fece8dd42771f1df975c6c0445770d0c292bf7547c2cae04a6c0cc57540925",
            },
            ModelFile {
                name: "tiny-tokens.txt",
                bytes: 816_730,
                sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126",
            },
        ],
    },
];

/// The model called `id`; anything else (a path, say) is refused.
pub fn find(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every file is pinned to a commit and a full SHA-256, and only known ids are found.
    #[test]
    fn every_file_is_pinned() {
        for m in MODELS {
            assert_eq!(m.revision.len(), 40, "{}", m.id);
            assert!(m.files.last().unwrap().name.ends_with("tokens.txt"));
            for f in m.files {
                assert!(f.sha256.len() == 64 && f.bytes > 0, "{}", f.name);
                assert!(!f.name.contains(['/', '\\']), "{}", f.name);
            }
        }
        assert!(find("whisper-tiny").is_some());
        assert!(find("../nexum.db").is_none());
    }
}
