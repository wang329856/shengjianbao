// audio/transcription/mod.rs
//
// Transcription module: Provider abstraction, engine management, and worker pool.

pub mod meeting_api;
pub mod bailian_filetrans;
pub(crate) mod bailian_streaming;
mod live_speakers;
pub mod local_service;
pub mod diarization;
pub mod speaker_models;
pub mod model_diagnostics;
pub mod speaker_names;
pub mod transcript_edits;
pub(crate) mod streaming;
pub mod provider;
pub mod whisper_provider;
pub mod parakeet_provider;
pub mod engine;
pub mod worker;

// Re-export commonly used types
pub use provider::{TranscriptionError, TranscriptionProvider, TranscriptResult};
pub use whisper_provider::WhisperProvider;
pub use parakeet_provider::ParakeetProvider;
pub use engine::{
    TranscriptionEngine,
    validate_transcription_model_ready,
    get_or_init_transcription_engine,
    get_or_init_whisper
};
pub use worker::{
    start_transcription_task,
    reset_speech_detected_flag,
    TranscriptUpdate
};
