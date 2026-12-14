use sherpa_onnx::{
    SpeakerEmbeddingExtractor, SpeakerEmbeddingExtractorConfig, SpeakerEmbeddingManager,
};
use std::{collections::VecDeque, path::Path};

pub(super) struct LiveSpeakers {
    extractor: SpeakerEmbeddingExtractor,
    roster: SpeakerEmbeddingManager,
    count: usize,
}

impl LiveSpeakers {
    pub(super) fn load(path: &Path) -> Option<Self> {
        if !path.is_file() {
            return None;
        }
        let extractor = SpeakerEmbeddingExtractor::create(&SpeakerEmbeddingExtractorConfig {
            model: Some(path.to_str()?.to_owned()),
            num_threads: 2,
            ..Default::default()
        })?;
        let roster = SpeakerEmbeddingManager::create(extractor.dim())?;
        Some(Self {
            extractor,
            roster,
            count: 0,
        })
    }

    pub(super) fn identify(&mut self, samples: &[f32], rate: u32) -> Option<String> {
        let stream = self.extractor.create_stream()?;
        stream.accept_waveform(rate as i32, samples);
        stream.input_finished();
        if !self.extractor.is_ready(&stream) {
            return None;
        }
        let embedding = self.extractor.compute(&stream)?;
        if !embedding.iter().all(|value| value.is_finite()) {
            return None;
        }
        let limit = super::super::live_controls::speaker_limit();
        if self.count > limit {
            let matches = self.roster.get_best_matches(&embedding, -1.0, self.count as i32);
            return matches.into_iter().find(|candidate| candidate.name.strip_prefix("说话人 ")
                .and_then(|number| number.parse::<usize>().ok()).is_some_and(|number| number <= limit))
                .map(|candidate| super::super::live_controls::speaker_name(candidate.name));
        }
        if let Some(name) = self
            .roster
            .search(&embedding, if self.count >= limit { -1.0 } else { 0.45 })
            .filter(|name| !name.is_empty())
        {
            return Some(super::super::live_controls::speaker_name(name));
        }
        if self.count >= limit {
            return None;
        }
        let name = format!("说话人 {}", self.count + 1);
        if !self.roster.add(&name, &embedding) {
            return None;
        }
        self.count += 1;
        Some(super::super::live_controls::speaker_name(name))
    }
}

pub(super) struct SentAudio {
    rate: u32,
    samples: VecDeque<f32>,
    consumed: u64,
}

impl SentAudio {
    pub(super) fn new(rate: u32) -> Self {
        Self {
            rate,
            samples: VecDeque::new(),
            consumed: 0,
        }
    }

    pub(super) fn push(&mut self, values: &[f32]) {
        self.samples.extend(values);
        let excess = self.samples.len().saturating_sub(self.rate as usize * 60);
        self.samples.drain(..excess);
        self.consumed += excess as u64;
    }

    pub(super) fn sentence(&self, start: f64, end: f64) -> Option<Vec<f32>> {
        let first = (start * self.rate as f64).round() as u64;
        let last = ((end * self.rate as f64).round() as u64)
            .min(self.consumed + self.samples.len() as u64);
        if first < self.consumed {
            return None;
        }
        let length = last.saturating_sub(first);
        if length < self.rate as u64 * 3 / 4 {
            return None;
        }
        let window = length.min(self.rate as u64 * 5);
        let offset = (first - self.consumed + (length - window) / 2) as usize;
        Some(
            self.samples
                .range(offset..offset + window as usize)
                .copied()
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_the_final_sentence_interval_after_history_rollover() {
        let mut audio = SentAudio::new(4);
        audio.push(&vec![0.; 240]);
        audio.push(&[1., 2., 3., 4.]);
        assert_eq!(audio.sentence(60., 61.).unwrap(), vec![1., 2., 3., 4.]);
        assert!(audio.sentence(0., 1.).is_none());
        assert!(audio.sentence(60., 60.25).is_none());
    }

    #[test]
    fn missing_model_is_recoverable() {
        assert!(LiveSpeakers::load(Path::new("missing-campplus.onnx")).is_none());
    }

    #[test]
    #[ignore = "requires bundled ONNX runtime and local CAM++ reference audio"]
    fn chinese_reference_speakers_retain_identity_across_turns() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut speakers = LiveSpeakers::load(&root.join("assets/campplus.onnx")).unwrap();
        for (file, limit, expected) in [
            ("speaker1_a_cn_16k.wav", None, "说话人 1"),
            ("speaker2_a_cn_16k.wav", None, "说话人 2"),
            ("speaker1_b_cn_16k.wav", None, "说话人 1"),
            ("speaker2_a_cn_16k.wav", Some(1), "说话人 1"),
            ("speaker2_a_cn_16k.wav", Some(2), "说话人 2"),
        ] {
            crate::audio::live_controls::RecordingControls { source: Default::default(), speaker_count: limit }.apply();
            let file = root
                .join("../../backend/chinese_meeting/models/campplus-speaker/examples")
                .join(file);
            let samples = crate::audio::decoder::decode_audio_file(&file)
                .unwrap()
                .to_whisper_format();
            let audio: Vec<_> = samples
                .iter()
                .take(80000)
                .flat_map(|sample| [*sample; 3])
                .collect();
            assert_eq!(speakers.identify(&audio, 48000).as_deref(), Some(expected));
        }
        crate::audio::live_controls::RecordingControls::default().apply();
    }
}
