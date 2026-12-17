use anyhow::{ensure, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use sqlx::{Sqlite, SqlitePool, Transaction};

#[derive(Deserialize)]
pub struct NoteImage {
    name: String,
    data: String,
}

fn mime(content: &[u8]) -> Option<&'static str> {
    match content {
        [137, 80, 78, 71, 13, 10, 26, 10, ..] => Some("png"),
        [255, 216, 255, ..] => Some("jpeg"),
        [71, 73, 70, 56, 55 | 57, 97, ..] => Some("gif"),
        [82, 73, 70, 70, _, _, _, _, 87, 69, 66, 80, ..] => Some("webp"),
        _ => None,
    }
}

pub async fn store(
    transaction: &mut Transaction<'_, Sqlite>,
    meeting_id: &str,
    images: Vec<NoteImage>,
) -> Result<()> {
    ensure!(images.len() <= 100, "单份纪要最多保留 100 张图片");
    let mut total = 0;
    for image in images {
        ensure!(image.data.len() <= 12 * 1024 * 1024, "图片过大");
        let content = STANDARD.decode(image.data)?;
        total += content.len();
        ensure!(total <= 8 * 1024 * 1024, "单份纪要图片总大小超过 8 MiB");
        let format = mime(&content).ok_or_else(|| anyhow::anyhow!("未知图片类型"))?;
        let number = image.name.strip_prefix("image-").and_then(|name| name.split_once('.'));
        ensure!(number.is_some_and(|(index, ext)| index.parse::<u8>().is_ok() && ext == format), "无效的图片引用");
        sqlx::query("INSERT INTO note_images(meeting_id,name,content) VALUES(?,?,?)")
            .bind(meeting_id)
            .bind(image.name)
            .bind(content)
            .execute(&mut **transaction)
            .await?;
    }
    Ok(())
}

pub async fn load(pool: &SqlitePool, meeting_id: &str, name: &str) -> Result<String> {
    let content: Vec<u8> = sqlx::query_scalar("SELECT content FROM note_images WHERE meeting_id=? AND name=?")
        .bind(meeting_id)
        .bind(name)
        .fetch_one(pool)
        .await?;
    let format = mime(&content).ok_or_else(|| anyhow::anyhow!("图片格式无效"))?;
    Ok(format!("data:image/{format};base64,{}", STANDARD.encode(content)))
}

#[tauri::command]
pub async fn read_note_image(
    state: tauri::State<'_, crate::state::AppState>,
    meeting_id: String,
    name: String,
) -> Result<String, String> {
    load(state.db_manager.pool(), &meeting_id, &name)
        .await
        .map_err(|_| "无法读取当前笔记的图片".into())
}
