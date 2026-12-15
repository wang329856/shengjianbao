use anyhow::{ensure, Result};
use ring::signature::{UnparsedPublicKey, ED25519};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{io::Write, time::Duration};

const KEY: &str = "609c0891a67ebfdd07b4146d684a3f3660558b41fa070501d7f4c89a5d3e7f41";
const REPO: &str = "wang329856/shengjianbao";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    body: Option<String>,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
}

#[derive(Serialize)]
pub struct Update {
    version: String,
    notes: String,
    size: u64,
    name: String,
    tag: String,
}

fn select(release: Release) -> Result<Option<Update>> {
    let tag = release.tag_name;
    let version = Version::parse(tag.strip_prefix('v').unwrap_or(&tag))?;
    if release.draft || release.prerelease || !version.pre.is_empty() || !version.build.is_empty()
        || version <= Version::parse(env!("CARGO_PKG_VERSION"))? { return Ok(None); }
    let name = format!("Shengjian_{version}_x64-setup.exe");
    let size = release.assets.iter().find(|asset| asset.name == name).map_or(0, |asset|asset.size);
    ensure!((1..=1024*1024*1024).contains(&size), "发布页缺少匹配的 Windows 安装包");
    ensure!(release.assets.iter().any(|asset|asset.name == format!("{name}.sig") && (128..=130).contains(&asset.size)), "发布包缺少有效签名，已停止更新");
    Ok(Some(Update {name, version:version.to_string(), notes:release.body.unwrap_or_default().chars().take(5000).collect(),size,tag}))
}

fn verify(key:&[u8], update:&Update, hash:&str, signature:&str) -> Result<()> {
    let message = format!("{}\n{}\n{hash}\n",update.name,update.size);
    UnparsedPublicKey::new(&ED25519,key).verify(message.as_bytes(), &hex::decode(signature.trim())?)
        .map_err(|_|anyhow::anyhow!("更新签名或文件摘要不匹配，已阻止安装"))
}

async fn fetch(client:&reqwest::Client) -> Result<Option<Update>> {
    let release = client.get(format!("https://api.github.com/repos/{REPO}/releases/latest"))
        .timeout(Duration::from_secs(20)).send().await?.error_for_status()?.json::<Release>().await?;
    select(release)
}

fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder().https_only(true).user_agent("Shengjian-Desktop")
        .connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(900)).build()?)
}

#[tauri::command]
pub async fn check_release() -> Result<Option<Update>,String> {
    fetch(&client().map_err(|error|error.to_string())?).await.map_err(|error|error.to_string())
}

async fn install(app:&tauri::AppHandle,pool:&sqlx::SqlitePool,version:&str) -> Result<()> {
    use tauri::Emitter;
    ensure!(cfg!(all(windows,target_arch="x86_64")),"仅支持 Windows x64");
    let client = client()?;
    let update = fetch(&client).await?.ok_or_else(||anyhow::anyhow!("没有可安装的更新"))?;
    ensure!(update.version==version,"版本已更改，请重新检查");
    let url = format!("https://github.com/{REPO}/releases/download/{}/{}",update.tag,update.name);
    let signature = client.get(format!("{url}.sig")).send().await?.error_for_status()?.text().await?;
    ensure!(signature.trim().len()==128,"签名格式无效");
    let mut response=client.get(url).send().await?.error_for_status()?;
    let folder=tempfile::tempdir()?;
    let path=folder.path().join(&update.name);
    let mut file=std::fs::File::create_new(&path)?;
    let mut digest=Sha256::new();
    let mut received=0u64;
    let mut reported=0;
    while let Some(chunk)=response.chunk().await? {
        received+=chunk.len() as u64;
        ensure!(received<=update.size,"更新大小不匹配");
        file.write_all(&chunk)?;
        digest.update(&chunk);
        let percent=received.saturating_mul(100)/update.size.max(1);
        if percent>reported {
            reported=percent;
            let _=app.emit("release-progress",percent);
        }
    }
    ensure!(received==update.size,"下载不完整");
    file.sync_all()?;
    drop(file);
    verify(&hex::decode(KEY)?,&update,&hex::encode(digest.finalize()),&signature)?;
    let _job=crate::audio::common::try_acquire_meeting_job().map_err(anyhow::Error::msg)?;
    let pending:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM summary_processes WHERE lower(status) IN ('pending','processing','generating'))").fetch_one(pool).await?;
    ensure!(!pending && !crate::audio::recording_commands::is_recording().await,"请等待录音或纪要任务结束后再更新");
    std::process::Command::new(path).spawn()?;
    let _directory=folder.keep();
    Ok(())
}

#[tauri::command]
pub async fn install_release(app:tauri::AppHandle,state:tauri::State<'_,crate::state::AppState>,version:String) -> Result<(),String> {
    install(&app,state.db_manager.pool(),&version).await.map_err(|error|error.to_string())?;
    app.exit(0);
    Ok(())
}

#[test]
fn update_requires_new_stable_signed_release() {
    use ring::signature::{Ed25519KeyPair,KeyPair};
    let mut release=serde_json::json!({"tag_name":"v9.0.0","draft":false,"prerelease":false,"assets":[]});
    let parse=|value:&serde_json::Value|select(serde_json::from_value(value.clone()).unwrap());
    assert!(parse(&release).is_err());
    let name="Shengjian_9.0.0_x64-setup.exe";
    release["assets"]=serde_json::json!([{"name":name,"size":3},{"name":format!("{name}.sig"),"size":129}]);
    let update=parse(&release).unwrap().unwrap();
    let key=Ed25519KeyPair::from_seed_unchecked(&[7;32]).unwrap();
    let hash=hex::encode(Sha256::digest(b"abc"));
    let signature=hex::encode(key.sign(format!("{name}\n3\n{hash}\n").as_bytes()));
    assert!(verify(key.public_key().as_ref(),&update,&hash,&signature).is_ok());
    assert!(verify(key.public_key().as_ref(),&update,"tampered",&signature).is_err());
    assert!(verify(&hex::decode(KEY).unwrap(),&update,&hash,&signature).is_err());
    for tag in ["v0.1.0","v9.0.0-beta.1",env!("CARGO_PKG_VERSION")] {
        release["tag_name"]=serde_json::json!(tag);
        assert!(parse(&release).unwrap().is_none());
    }
}
