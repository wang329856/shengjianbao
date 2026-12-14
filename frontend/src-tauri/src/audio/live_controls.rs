use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicU32, AtomicU8, Ordering},
    LazyLock, Mutex,
};
use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

static SOURCE: AtomicU8 = AtomicU8::new(0);
static SPEAKERS: AtomicU32 = AtomicU32::new(0);
static NAMES: LazyLock<Mutex<HashMap<String, String>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingControls {
    pub source: CaptureSource,
    pub speaker_count: Option<u32>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum CaptureSource {
    #[default]
    Both,
    Microphone,
    System,
}

impl CaptureSource {
    pub fn check_devices(self, microphone: bool, system: bool) -> Result<(), String> {
        if self != Self::System && !microphone {
            return Err("麦克风不可用，请连接设备或将收音来源改为「电脑音频」".into());
        }
        if self != Self::Microphone && !system {
            return Err("电脑音频不可用，请检查输出设备或将收音来源改为「麦克风」".into());
        }
        Ok(())
    }
}

impl RecordingControls {
    fn validate(&self) -> Result<(), String> {
        if self
            .speaker_count
            .is_some_and(|count| !(1..=50).contains(&count))
        {
            return Err("说话人数须为 1 至 50，或留空自动识别".into());
        }
        Ok(())
    }

    pub(super) fn apply(&self) {
        SOURCE.store(
            match self.source {
                CaptureSource::Both => 0,
                CaptureSource::Microphone => 1,
                CaptureSource::System => 2,
            },
            Ordering::Release,
        );
        SPEAKERS.store(self.speaker_count.unwrap_or(0), Ordering::Release);
    }
}

pub fn capture_source() -> CaptureSource {
    match SOURCE.load(Ordering::Acquire) {
        1 => CaptureSource::Microphone,
        2 => CaptureSource::System,
        _ => CaptureSource::Both,
    }
}
pub fn microphone_enabled() -> bool {
    capture_source() != CaptureSource::System
}
pub fn speaker_limit() -> usize {
    match SPEAKERS.load(Ordering::Acquire) {
        0 => 50,
        count => count as usize,
    }
}

pub fn speaker_name(name: String) -> String {
    NAMES.lock().unwrap().get(&name).cloned().unwrap_or(name)
}

pub fn rename_speaker(old: &str, new: &str) {
    let mut names = NAMES.lock().unwrap();
    for name in names.values_mut() {
        if name == old {
            *name = new.to_owned();
        }
    }
    names.insert(old.to_owned(), new.to_owned());
}

pub fn begin_session<R: Runtime>(
    app: &AppHandle<R>,
    mic: bool,
    system: bool,
) -> Result<(), String> {
    let controls = get_recording_controls(app.clone())?;
    controls.source.check_devices(mic, system)?;
    controls.apply();
    NAMES.lock().unwrap().clear();
    Ok(())
}

#[tauri::command]
pub fn get_recording_controls<R: Runtime>(app: AppHandle<R>) -> Result<RecordingControls, String> {
    let store = app
        .store("recording-controls.json")
        .map_err(|error| error.to_string())?;
    let controls: RecordingControls = store
        .get("controls")
        .map(serde_json::from_value)
        .transpose()
        .map_err(|error| error.to_string())?
        .unwrap_or_default();
    controls.validate()?;
    Ok(controls)
}

#[tauri::command]
pub fn set_recording_controls<R: Runtime>(
    app: AppHandle<R>,
    controls: RecordingControls,
) -> Result<RecordingControls, String> {
    controls.validate()?;
    super::recording_commands::validate_capture_source(controls.source)?;
    let store = app
        .store("recording-controls.json")
        .map_err(|error| error.to_string())?;
    let previous = store.get("controls");
    store.set(
        "controls",
        serde_json::to_value(&controls).map_err(|error| error.to_string())?,
    );
    if let Err(error) = store.save() {
        match previous {
            Some(value) => {
                store.set("controls", value);
            }
            None => {
                store.delete("controls");
            }
        }
        return Err(error.to_string());
    }
    controls.apply();
    Ok(controls)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_only_the_requested_devices() {
        assert!(CaptureSource::Both.check_devices(true, true).is_ok());
        assert!(CaptureSource::Both.check_devices(true, false).is_err());
        assert!(CaptureSource::Both.check_devices(false, true).is_err());
        assert!(CaptureSource::System.check_devices(false, true).is_ok());
        assert!(CaptureSource::Microphone.check_devices(true, false).is_ok());
    }

    #[test]
    fn validates_live_controls_without_accepting_invalid_sources_or_counts() {
        assert!(RecordingControls::default().validate().is_ok());
        for count in [0, 51, u32::MAX] {
            assert!(RecordingControls {
                source: CaptureSource::Both,
                speaker_count: Some(count)
            }
            .validate()
            .is_err());
        }
        assert!(serde_json::from_str::<RecordingControls>(
            r#"{"source":"unknown","speakerCount":2}"#
        )
        .is_err());
        assert!(serde_json::from_str::<RecordingControls>(
            r#"{"source":"system","speakerCount":2}"#
        )
        .unwrap()
        .validate()
        .is_ok());
    }
}
