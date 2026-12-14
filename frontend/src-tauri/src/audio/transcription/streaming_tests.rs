//! Native HTTP contracts using disposable loopback fixtures only.
use super::*;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::time::timeout;

#[test]
fn native_preview_uses_its_own_saved_mode_and_gpu_model() {
    let mut config = MeetingApiConfig::default();
    assert!(!builtin_preview_enabled(
        &config,
        "qwen",
        "qwen3-asr:1.7b-gpu"
    ));
    config.qwen_output_mode = "streaming".into();
    // Legacy API connection and output mode do not control native previews.
    config.mode = "online".into();
    config.endpoint = "invalid unused endpoint".into();
    for model in ["qwen3-asr:0.6b-gpu", "qwen3-asr:1.7b-gpu"] {
        assert!(builtin_preview_enabled(&config, "qwen", model));
    }
    for model in ["qwen3-asr:0.6b", "qwen3-asr:1.7b", "unknown-gpu"] {
        assert!(!builtin_preview_enabled(&config, "qwen", model));
    }
    assert!(!builtin_preview_enabled(
        &config,
        "meeting-api",
        "qwen3-asr:1.7b-gpu"
    ));
}

async fn read_multipart(stream: &mut TcpStream) {
    let mut bytes = Vec::new();
    let mut buffer = [0_u8; 4096];
    let (header_end, content_length) = loop {
        let count = stream.read(&mut buffer).await.unwrap();
        assert!(count > 0, "request closed before headers");
        bytes.extend_from_slice(&buffer[..count]);
        assert!(bytes.len() < 1024 * 1024);
        if let Some(end) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
            let headers = std::str::from_utf8(&bytes[..end]).unwrap();
            assert!(headers.starts_with("POST /v1/audio/transcriptions/stream "));
            let length = headers
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().unwrap())
                })
                .expect("multipart fixture must have Content-Length");
            break (end + 4, length);
        }
    };
    while bytes.len() - header_end < content_length {
        let count = stream.read(&mut buffer).await.unwrap();
        assert!(count > 0, "request closed before multipart body");
        bytes.extend_from_slice(&buffer[..count]);
        assert!(bytes.len() < 1024 * 1024);
    }
}

async fn headers(stream: &mut TcpStream) {
    stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n").await.unwrap();
}

async fn chunk(stream: &mut TcpStream, bytes: &[u8]) {
    stream
        .write_all(format!("{:x}\r\n", bytes.len()).as_bytes())
        .await
        .unwrap();
    stream.write_all(bytes).await.unwrap();
    stream.write_all(b"\r\n").await.unwrap();
    stream.flush().await.unwrap();
}

fn fixture_snapshot() -> Snapshot {
    Snapshot {
        audio: vec![0.0; 3200],
        start: 0.0,
        end: 0.2,
        cancelled: CancellationToken::new(),
    }
}

async fn listener_config() -> (TcpListener, MeetingApiConfig) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = MeetingApiConfig {
        endpoint: format!("http://{}/v1", listener.local_addr().unwrap()),
        ..Default::default()
    };
    (listener, config)
}

#[tokio::test]
async fn final_priority_cancellation_does_not_leak_pending_count() {
    assert_eq!(FINALS_PENDING.load(Ordering::SeqCst), 0);
    let gate = INFERENCE_GATE.clone().lock_owned().await;
    let waiting = tokio::spawn(final_priority());
    timeout(Duration::from_secs(2), async {
        while FINALS_PENDING.load(Ordering::SeqCst) != 1 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    waiting.abort();
    assert!(matches!(waiting.await, Err(error) if error.is_cancelled()));
    assert_eq!(FINALS_PENDING.load(Ordering::SeqCst), 0);
    assert!(timeout(Duration::from_millis(30), final_priority())
        .await
        .is_err());
    assert_eq!(FINALS_PENDING.load(Ordering::SeqCst), 0);
    drop(gate);
    let next = timeout(Duration::from_secs(2), final_priority())
        .await
        .unwrap();
    assert_eq!(FINALS_PENDING.load(Ordering::SeqCst), 1);
    drop(next);
    assert_eq!(FINALS_PENDING.load(Ordering::SeqCst), 0);
    assert!(INFERENCE_GATE.try_lock().is_ok());
}

#[tokio::test]
async fn http_chunked_sse_preserves_utf8_and_delivers_before_final_or_close() {
    let (listener, config) = listener_config().await;
    let (partial_tx, partial_rx) = oneshot::channel();
    let (release_tx, release_rx) = oneshot::channel();
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        read_multipart(&mut stream).await;
        headers(&mut stream).await;
        // Each UTF-8 byte is its own HTTP chunk, including splits inside Chinese.
        for byte in "data: {\"text\":\"中文\",\"done\":false}\r\n\r\n".as_bytes() {
            chunk(&mut stream, &[*byte]).await;
        }
        timeout(Duration::from_secs(3), partial_rx)
            .await
            .unwrap()
            .unwrap();
        chunk(
            &mut stream,
            "data: {\"text\":\"中文结果\",\"done\":true}\n\n".as_bytes(),
        )
        .await;
        // Keep socket/body open after final: consumer must finish on done=true.
        let _ = release_rx.await;
        let _ = stream.write_all(b"0\r\n\r\n").await;
    });
    let client = reqwest::Client::new();
    let snapshot = fixture_snapshot();
    let stop = CancellationToken::new();
    let mut partial_tx = Some(partial_tx);
    let mut texts = Vec::new();
    timeout(
        Duration::from_secs(5),
        stream_snapshot(&client, &config, &snapshot, &stop, |text, complete| {
            texts.push((text.to_string(), complete));
            if text == "中文" {
                if let Some(sender) = partial_tx.take() {
                    let _ = sender.send(());
                }
            }
        }),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(
        texts,
        [("中文".to_string(), false), ("中文结果".to_string(), true)]
    );
    assert!(
        !server.is_finished(),
        "server must remain open until consumer sees done"
    );
    let _ = release_tx.send(());
    timeout(Duration::from_secs(2), server)
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn cancellation_interrupts_hanging_http_body_without_request_timeout() {
    for cancel_snapshot in [false, true] {
        let (listener, config) = listener_config().await;
        let (ready_tx, ready_rx) = oneshot::channel();
        let (release_tx, release_rx) = oneshot::channel();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            read_multipart(&mut stream).await;
            headers(&mut stream).await;
            chunk(&mut stream, b": keepalive\n\n").await;
            let _ = ready_tx.send(());
            let _ = release_rx.await;
        });
        let snapshot = fixture_snapshot();
        let stop = CancellationToken::new();
        let trigger = if cancel_snapshot {
            snapshot.cancelled.clone()
        } else {
            stop.clone()
        };
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(300))
            .build()
            .unwrap();
        let request = tokio::spawn(async move {
            stream_snapshot(&client, &config, &snapshot, &stop, |_, _| {
                panic!("fixture has no text")
            })
            .await
        });
        timeout(Duration::from_secs(3), ready_rx)
            .await
            .unwrap()
            .unwrap();
        trigger.cancel();
        timeout(Duration::from_secs(1), request)
            .await
            .expect("cancel must interrupt body immediately")
            .unwrap()
            .unwrap();
        let _ = release_tx.send(());
        timeout(Duration::from_secs(2), server)
            .await
            .unwrap()
            .unwrap();
    }
}
