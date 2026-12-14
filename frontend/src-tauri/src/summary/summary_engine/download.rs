//! Resumable model transfer. A failed source must not discard downloaded bytes.
use anyhow::{anyhow, bail, Context, Result};
use futures_util::StreamExt;
use reqwest::{header, Client, StatusCode};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, path::Path, time::{Duration, Instant}};
use tokio::{fs, io::{AsyncReadExt, AsyncWriteExt}, sync::RwLock};

use super::model_manager::DownloadProgress;

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct IntegrityError(pub &'static str);

async fn wait_cancelled(cancelled: &RwLock<HashSet<String>>, model: &str) {
    loop {
        if cancelled.read().await.contains(model) { return; }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

pub async fn verify_file(path: &Path, integrity: Option<(u64, &str)>) -> Result<()> {
    let mut file = fs::File::open(path).await?;
    if let Some((expected_size, expected_hash)) = integrity {
        if file.metadata().await?.len() != expected_size { return Err(IntegrityError("模型文件尚未完整下载，已保留进度").into()); }
        let mut digest = Sha256::new();
        let mut block = vec![0; 1024 * 1024];
        loop {
            let count = file.read(&mut block).await?;
            if count == 0 { break; }
            digest.update(&block[..count]);
        }
        if format!("{:x}", digest.finalize()) != expected_hash {
            return Err(IntegrityError("模型 SHA256 校验失败，文件已保留；请删除此模型后重新下载").into());
        }
    }
    Ok(())
}

// Strictly validate the offset before opening the file for append.
fn response_layout(status: StatusCode, range: Option<&str>, length: Option<u64>, offset: u64, expected: Option<u64>) -> Result<u64> {
    let total = if status == StatusCode::PARTIAL_CONTENT {
        let (bounds, total) = range.and_then(|r| r.strip_prefix("bytes ")).and_then(|r| r.split_once('/'))
            .ok_or_else(|| anyhow!("下载源缺少有效 Content-Range，已保留断点"))?;
        let (start, end) = bounds.split_once('-').ok_or_else(|| anyhow!("下载源返回了无效断点"))?;
        let start: u64 = start.parse()?;
        let end: u64 = end.parse()?;
        let total: u64 = total.parse()?;
        if start != offset || end < start || end >= total || length.is_some_and(|len| len != end - start + 1) {
            bail!("下载源返回的断点与本地进度不符，已保留文件");
        }
        total
    } else if status == StatusCode::OK && offset == 0 {
        length.or(expected).ok_or_else(|| anyhow!("下载源未提供文件长度"))?
    } else {
        bail!("下载源暂不可用或不支持当前断点：HTTP {}", status);
    };
    if total == 0 || expected.is_some_and(|size| size != total) { bail!("下载源模型大小与已验证版本不符"); }
    Ok(total)
}

async fn transfer(client: &Client, source: &str, path: &Path, integrity: Option<(u64, &str)>, progress: &mut Option<Box<dyn Fn(DownloadProgress) + Send>>, cancelled: &RwLock<HashSet<String>>, model: &str) -> Result<()> {
    let offset = match fs::metadata(path).await {
        Ok(info) => info.len(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => 0,
        Err(error) => return Err(error.into()),
    };
    if integrity.is_some_and(|(size, _)| offset > size) { return Err(IntegrityError("本地模型大小超过预期，请删除此模型后重新下载").into()); }
    let mut request = client.get(source).header(header::ACCEPT_ENCODING, "identity");
    if offset > 0 { request = request.header(header::RANGE, format!("bytes={offset}-")); }
    let response = tokio::select! {
        biased;
        _ = wait_cancelled(cancelled, model) => bail!("CANCELLED: 已取消下载，进度已保留"),
        result = request.send() => result.context("无法连接模型下载源")?,
    };
    let total = response_layout(response.status(), response.headers().get(header::CONTENT_RANGE).and_then(|r| r.to_str().ok()), response.content_length(), offset, integrity.map(|(size, _)| size))?;
    let mut output = fs::OpenOptions::new().create(true).append(true).open(path).await?;
    if let Some(callback) = progress.as_ref() { callback(DownloadProgress::new(offset, total, 0.0)); }
    let mut stream = response.bytes_stream();
    let mut downloaded = offset;
    let mut reported = offset;
    let mut last_report = Instant::now();
    loop {
        let next = tokio::select! {
            biased;
            _ = wait_cancelled(cancelled, model) => bail!("CANCELLED: 已取消下载，进度已保留"),
            result = tokio::time::timeout(Duration::from_secs(60), stream.next()) => result.context("下载连接停顿，正在保留断点")?,
        };
        let Some(chunk) = next else { break; };
        let chunk = chunk.context("模型下载连接中断")?;
        if downloaded + chunk.len() as u64 > total { bail!("下载源返回了超出预期的数据"); }
        // Write directly so every successful chunk is durable for the next request.
        output.write_all(&chunk).await?;
        // Finish Tokio's queued filesystem write before allowing cancellation/retry.
        output.flush().await?;
        downloaded += chunk.len() as u64;
        if last_report.elapsed() >= Duration::from_millis(500) || downloaded == total {
            if let Some(callback) = progress.as_ref() {
                callback(DownloadProgress::new(downloaded, total, (downloaded - reported) as f64 / 1048576.0 / last_report.elapsed().as_secs_f64().max(0.001)));
            }
            last_report = Instant::now();
            reported = downloaded;
        }
    }
    output.flush().await?;
    if downloaded != total { bail!("下载连接提前结束，已保留断点"); }
    verify_file(path, integrity).await
}

pub async fn download_file(sources: &[String], path: &Path, integrity: Option<(u64, &str)>, cancelled: &RwLock<HashSet<String>>, model: &str, progress: Option<Box<dyn Fn(DownloadProgress) + Send>>) -> Result<()> {
    download_with_attempts(sources, path, integrity, cancelled, model, progress, 6, Duration::from_secs(2)).await
}

async fn download_with_attempts(sources: &[String], path: &Path, integrity: Option<(u64, &str)>, cancelled: &RwLock<HashSet<String>>, model: &str, mut progress: Option<Box<dyn Fn(DownloadProgress) + Send>>, attempts: usize, delay: Duration) -> Result<()> {
    if sources.is_empty() { bail!("未配置模型下载源"); }
    let client = Client::builder()
        .user_agent(crate::model_sources::DOWNLOAD_USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(3600))
        .build()?;
    let mut last_error = anyhow!("模型下载失败");
    for attempt in 0..attempts {
        if cancelled.read().await.contains(model) { bail!("CANCELLED: 已取消下载，进度已保留"); }
        let result = async {
            if integrity.is_some_and(|(size, _)| std::fs::metadata(path).is_ok_and(|info| info.len() == size)) {
                return verify_file(path, integrity).await;
            }
            transfer(&client, &sources[attempt % sources.len()], path, integrity, &mut progress, cancelled, model).await
        };
        let result = result.await;
        if cancelled.read().await.contains(model) { bail!("CANCELLED: 已取消下载，进度已保留"); }
        match result {
            Ok(()) => return Ok(()),
            Err(error) if error.downcast_ref::<IntegrityError>().is_some() => return Err(error),
            Err(error) => last_error = error,
        }
        log::warn!("模型 {} 下载第 {}/{} 次失败，保留断点并切换源：{}", model, attempt + 1, attempts, last_error);
        if attempt + 1 < attempts {
            tokio::select! {
                biased;
                _ = wait_cancelled(cancelled, model) => return Err(anyhow!("CANCELLED: 已取消下载，进度已保留")),
                _ = tokio::time::sleep(delay * (attempt as u32 + 1).min(3)) => {},
            }
        }
    }
    Err(last_error.context("多次尝试后仍未下载完成，已保留断点，点击重试可继续"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};

    async fn request(socket: &mut tokio::net::TcpStream) -> String {
        let mut request = Vec::new();
        while !request.ends_with(b"\r\n\r\n") {
            let mut byte = [0; 1];
            socket.read_exact(&mut byte).await.unwrap();
            request.push(byte[0]);
        }
        String::from_utf8(request).unwrap().to_ascii_lowercase()
    }

    #[tokio::test]
    async fn summary_download_resumes_interrupted_body_and_falls_back() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            request(&mut socket).await;
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 12\r\nConnection: close\r\n\r\nGGUF12").await.unwrap();
            drop(socket);
            let (mut socket, _) = listener.accept().await.unwrap();
            let text = request(&mut socket).await;
            assert!(text.starts_with("get /backup "));
            assert!(text.contains("range: bytes=6-"));
            socket.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 6\r\nContent-Range: bytes 6-11/12\r\nConnection: close\r\n\r\n345678").await.unwrap();
        });
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("model.gguf");
        let hash = format!("{:x}", Sha256::digest(b"GGUF12345678"));
        download_with_attempts(&[format!("http://{address}/primary"), format!("http://{address}/backup")], &path, Some((12, &hash)), &RwLock::new(HashSet::new()), "fixture", None, 2, Duration::ZERO).await.unwrap();
        assert_eq!(fs::read(path).await.unwrap(), b"GGUF12345678");
        server.await.unwrap();
    }

    #[test]
    fn summary_download_rejects_wrong_or_ignored_range() {
        assert!(response_layout(StatusCode::PARTIAL_CONTENT, Some("bytes 0-5/12"), Some(6), 6, Some(12)).is_err());
        assert!(response_layout(StatusCode::OK, None, Some(12), 6, Some(12)).is_err());
        assert!(response_layout(StatusCode::PARTIAL_CONTENT, Some("bytes 6-11/13"), Some(6), 6, Some(12)).is_err());
        assert!(response_layout(StatusCode::PARTIAL_CONTENT, Some("bytes 6-11/12"), Some(5), 6, Some(12)).is_err());
    }

    #[tokio::test]
    async fn summary_download_hash_failure_preserves_original_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("model.gguf");
        fs::write(&path, b"GGUFbad!").await.unwrap();
        let hash = format!("{:x}", Sha256::digest(b"GGUFgood"));
        let error = download_with_attempts(&["http://127.0.0.1:1/unused".into()], &path, Some((8, &hash)), &RwLock::new(HashSet::new()), "fixture", None, 1, Duration::ZERO).await.unwrap_err();
        assert!(error.to_string().contains("SHA256"));
        assert_eq!(fs::read(path).await.unwrap(), b"GGUFbad!");
    }

    #[tokio::test]
    async fn summary_download_cancels_while_waiting_for_headers() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("model.gguf");
        fs::write(&path, b"GGUF").await.unwrap();
        let flag = RwLock::new(HashSet::new());
        let cancel = async {
            let (mut socket, _) = listener.accept().await.unwrap();
            request(&mut socket).await;
            flag.write().await.insert("fixture".into());
            tokio::time::sleep(Duration::from_secs(1)).await;
        };
        let sources = [format!("http://{address}/slow")];
        let download = download_with_attempts(&sources, &path, None, &flag, "fixture", None, 1, Duration::ZERO);
        let (result, ()) = tokio::time::timeout(Duration::from_secs(2), async { tokio::join!(download, cancel) }).await.unwrap();
        assert!(result.unwrap_err().to_string().starts_with("CANCELLED:"));
        assert_eq!(fs::read(path).await.unwrap(), b"GGUF");
    }

    #[tokio::test]
    async fn summary_download_cancels_two_models_without_overwriting_marker() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let directory = tempfile::tempdir().unwrap();
        let first = directory.path().join("a.gguf");
        let second = directory.path().join("b.gguf");
        fs::write(&first, b"GGUF").await.unwrap();
        fs::write(&second, b"GGUF").await.unwrap();
        let flag = RwLock::new(HashSet::new());
        let cancel_both = async {
            let (mut a, _) = listener.accept().await.unwrap();
            request(&mut a).await;
            let (mut b, _) = listener.accept().await.unwrap();
            request(&mut b).await;
            flag.write().await.extend(["a".to_string(), "b".to_string()]);
            tokio::time::sleep(Duration::from_millis(300)).await;
        };
        let sources = [format!("http://{address}/wait")];
        let a = download_with_attempts(&sources, &first, None, &flag, "a", None, 1, Duration::ZERO);
        let b = download_with_attempts(&sources, &second, None, &flag, "b", None, 1, Duration::ZERO);
        let (a, b, ()) = tokio::time::timeout(Duration::from_secs(2), async { tokio::join!(a, b, cancel_both) }).await.unwrap();
        assert!(a.unwrap_err().to_string().starts_with("CANCELLED:"));
        assert!(b.unwrap_err().to_string().starts_with("CANCELLED:"));
        assert_eq!(fs::read(first).await.unwrap(), b"GGUF");
        assert_eq!(fs::read(second).await.unwrap(), b"GGUF");
    }
}
