use super::recording_saver::TranscriptSegment;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingEdit {
    pub transcript_id: String,
    pub expected_text: String,
    pub text: String,
    pub split_at: Option<usize>,
    pub speaker_name: Option<String>,
    pub expected_speaker: Option<String>,
    pub action: String,
}

pub fn apply(segments: &mut Vec<TranscriptSegment>, edit: &RecordingEdit) -> Result<(), String> {
    let index = segments
        .iter()
        .position(|segment| segment.id == edit.transcript_id)
        .ok_or("未找到已定稿段落，请刷新后重试")?;
    let segment = &segments[index];
    if segment.text != edit.expected_text {
        return Err("这段文字已经更改，请重新打开后编辑".into());
    }
    match edit.action.as_str() {
        "text" => {
            if edit.text.trim().is_empty() {
                return Err("段落不能为空".into());
            }
            if let Some(offset) = edit.split_at {
                let (first, second) =
                    super::transcription::transcript_edits::split_utf16(&edit.text, offset)?;
                let mut next = segment.clone();
                next.id = format!("split_{}", uuid::Uuid::new_v4());
                static SEQUENCE: std::sync::atomic::AtomicU64 =
                    std::sync::atomic::AtomicU64::new(2_000_000_000);
                next.sequence_id = SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let duration = (segment.audio_end_time - segment.audio_start_time).max(0.0);
                let boundary = segment.audio_start_time
                    + duration * offset as f64 / edit.text.encode_utf16().count() as f64;
                next.text = second.to_owned();
                next.confidence = None;
                segments[index].confidence = None;
                next.audio_start_time = boundary;
                next.duration = (next.audio_end_time - boundary).max(0.0);
                segments[index].text = first.to_owned();
                segments[index].audio_end_time = boundary;
                segments[index].duration = (boundary - segments[index].audio_start_time).max(0.0);
                segments.insert(index + 1, next);
            } else {
                segments[index].text = edit.text.clone();
                segments[index].confidence = None;
            }
        }
        "speaker" | "rename" => {
            if segment.speaker != edit.expected_speaker {
                return Err("此段的说话人已更改，请重新打开后编辑".into());
            }
            let name = edit
                .speaker_name
                .as_deref()
                .map(super::transcription::speaker_names::validate_name)
                .transpose()?
                .map(str::to_owned);
            if edit.action == "rename" {
                let old = segment
                    .speaker
                    .clone()
                    .ok_or("未分配的段落不能批量重命名")?;
                let new = name.ok_or("请输入说话人名称")?;
                if new != old
                    && segments
                        .iter()
                        .any(|segment| segment.speaker.as_deref() == Some(&new))
                {
                    return Err("此名称已被另一位说话人使用，请直接调整段落归属".into());
                }
                for segment in segments
                    .iter_mut()
                    .filter(|segment| segment.speaker.as_deref() == Some(&old))
                {
                    segment.speaker = Some(new.clone());
                    segment.manual = true;
                }
            } else {
                segments[index].speaker = name;
                segments[index].manual = true;
            }
        }
        _ => return Err("不支持的编辑操作".into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn segment() -> TranscriptSegment {
        TranscriptSegment {
            id: "seg_1".into(),
            sequence_id: 1,
            text: "你好😀，继续讨论".into(),
            speaker: Some("说话人 1".into()),
            audio_start_time: 2.0,
            audio_end_time: 8.0,
            duration: 6.0,
            display_time: "00:02".into(),
            confidence: Some(1.0), recognition: None, manual: false,
        }
    }

    fn edit() -> RecordingEdit {
        RecordingEdit {
            transcript_id: "seg_1".into(),
            expected_text: segment().text,
            text: "你好😀，继续讨论".into(),
            split_at: None,
            speaker_name: None,
            expected_speaker: segment().speaker,
            action: "text".into(),
        }
    }

    #[test]
    fn split_keeps_exact_text_speaker_order_and_timeline() {
        let mut segments = vec![segment()];
        let mut operation = edit();
        operation.split_at = Some(4);
        apply(&mut segments, &operation).unwrap();
        assert_eq!(segments.len(), 2);
        assert_eq!(
            segments
                .iter()
                .map(|segment| segment.text.as_str())
                .collect::<String>(),
            operation.text
        );
        assert_eq!(segments[0].speaker, segments[1].speaker);
        assert_eq!(segments[0].audio_end_time, segments[1].audio_start_time);
        assert_ne!(segments[0].sequence_id, segments[1].sequence_id);
        assert_eq!(segments[1].audio_end_time, 8.0);
    }

    #[test]
    fn stale_edits_and_surrogate_boundaries_do_not_mutate() {
        let mut segments = vec![segment()];
        let mut operation = edit();
        operation.split_at = Some(3);
        assert!(apply(&mut segments, &operation).is_err());
        operation.expected_text = "stale".into();
        operation.split_at = None;
        assert!(apply(&mut segments, &operation).is_err());
        assert_eq!(segments[0].text, segment().text);
    }

    #[test]
    fn rename_changes_all_matching_labels_but_never_text() {
        let mut segments = vec![segment(), segment()];
        let mut operation = edit();
        operation.action = "rename".into();
        operation.speaker_name = Some("主持人".into());
        apply(&mut segments, &operation).unwrap();
        assert!(segments
            .iter()
            .all(|segment| segment.speaker.as_deref() == Some("主持人")
                && segment.text == operation.expected_text));
    }
}
