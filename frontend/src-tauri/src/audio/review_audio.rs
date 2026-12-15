use std::{collections::VecDeque, sync::Mutex};

#[derive(Default)]
struct RecentAudio {
    rate: usize,
    total: usize,
    samples: VecDeque<i16>,
}

impl RecentAudio {
    fn push(&mut self, samples: &[f32]) {
        if self.rate == 0 { return; }
        self.total += samples.len();
        let excess = (self.samples.len() + samples.len()).saturating_sub(self.rate * 180);
        self.samples.drain(..excess.min(self.samples.len()));
        self.samples.extend(samples.iter().skip(samples.len().saturating_sub(self.rate * 180))
            .map(|sample| (sample.clamp(-1., 1.) * 32767.) as i16));
    }

    fn clip(&self, start: f64, end: f64) -> Result<Vec<u8>, String> {
        if !start.is_finite() || !end.is_finite() || start < 0. || end <= start || end-start > 60. {
            return Err("本段时间无效或超过 60 秒，请会后回听".into());
        }
        let earliest = self.total - self.samples.len();
        let first = (start * self.rate as f64).round() as usize;
        let last = ((end * self.rate as f64).round() as usize).min(self.total);
        if first < earliest || first >= last { return Err("仅缓存最近 3 分钟，请会后回听此段".into()); }
        let mut bytes = Vec::with_capacity(4 + 2 * (last-first));
        bytes.extend((self.rate as u32).to_le_bytes());
        for sample in self.samples.range(first-earliest..last-earliest) {
            bytes.extend(sample.to_le_bytes());
        }
        Ok(bytes)
    }
}

static RECENT: Mutex<Option<RecentAudio>> = Mutex::new(None);

pub(super) fn reset(rate: u32) {
    if let Ok(mut slot) = RECENT.lock() {
        *slot = (rate > 0).then(|| RecentAudio { rate: rate as usize, ..Default::default() });
    }
}

pub(super) fn push(samples: &[f32]) {
    if let Ok(mut slot) = RECENT.lock() {
        if let Some(audio) = slot.as_mut() { audio.push(samples); }
    }
}

#[tauri::command]
pub async fn replay_recent(start: f64, end: f64) -> Result<tauri::ipc::Response, String> {
    if !super::recording_commands::is_recording_paused().await { return Err("请先暂停录音，避免回放被重复录入".into()); }
    let slot = RECENT.lock().map_err(|_| "缓存不可用")?;
    Ok(tauri::ipc::Response::new(slot.as_ref().ok_or("没有本场录音缓存")?.clip(start, end)?))
}

#[test]
fn replay_bounds_keep_timeline() {
    let mut cache = RecentAudio {rate: 10, ..Default::default()};
    cache.push(&vec![0.;1800]);
    cache.push(&[1.;10]);
    assert!(cache.clip(0.,1.).is_err());
    assert!(cache.clip(1.,100.).is_err());
    let bytes=cache.clip(180.,181.).unwrap();
    assert_eq!(bytes.len(),24);
    assert_eq!(&bytes[4..6],&32767i16.to_le_bytes());
}
