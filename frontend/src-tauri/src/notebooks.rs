use crate::state::AppState;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};

#[tauri::command]
pub async fn library_previews(state: tauri::State<'_, AppState>, ids: Vec<String>) -> Result<std::collections::HashMap<String,String>,String> {
    if ids.is_empty() { return Ok(Default::default()); }
    if ids.len()>60 { return Err("每页最多预览 60 条笔记".into()); }
    let mut query = sqlx::QueryBuilder::<sqlx::Sqlite>::new(
        "SELECT m.id, COALESCE(CASE WHEN json_valid(s.result) THEN substr(json_extract(s.result,'$.markdown'),1,240) END,
        (SELECT substr(t.transcript,1,240) FROM transcripts t WHERE t.meeting_id=m.id ORDER BY t.segment_order,t.id LIMIT 1), '')
        FROM meetings m LEFT JOIN summary_processes s ON s.meeting_id=m.id WHERE m.id IN ("
    );
    query.push_bind(&ids[0]);
    for id in &ids[1..] { query.push(",").push_bind(id); }
    query.push(")");
    let rows:Vec<(String,String)>=query.build_query_as().fetch_all(state.db_manager.pool()).await.map_err(|error|error.to_string())?;
    Ok(rows.into_iter().collect())
}

#[derive(Serialize, Deserialize, FromRow)]
pub struct Topic {
    id: String,
    name: String,
    parent: Option<String>,
    template: String,
    words: String,
}

#[derive(Deserialize)]
#[serde(tag="action")]
pub enum Change {
    Preferences { words: String, automatic: bool },
    Save { topic: Topic },
    Remove { id: String },
    Assign { meetings: Vec<String>, id: String },
}

#[tauri::command]
pub async fn notebooks(state: tauri::State<'_, AppState>, change: Option<Change>) -> Result<serde_json::Value,String> {
    apply(state.db_manager.pool(), change).await.map_err(|error|error.to_string())
}

async fn apply(pool: &SqlitePool, change: Option<Change>) -> anyhow::Result<serde_json::Value> {
    let mut transaction = pool.begin().await?;
    match change {
        Some(Change::Preferences{words,automatic}) => {
            anyhow::ensure!(words.len()<=8192,"词库过长");
            sqlx::query("INSERT OR REPLACE INTO review_preferences VALUES(1,?,?)").bind(words).bind(automatic).execute(&mut *transaction).await?;
        }
        Some(Change::Save {topic}) => {
            anyhow::ensure!(!topic.id.is_empty() && topic.words.len() <= 8192, "专题或词库无效");
            if let Some(parent) = &topic.parent {
                let valid:bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM notebook_topics WHERE id=? AND parent IS NULL AND id<>?) AND NOT EXISTS(SELECT 1 FROM notebook_topics WHERE parent=?)")
                    .bind(parent).bind(&topic.id).bind(&topic.id).fetch_one(&mut *transaction).await?;
                anyhow::ensure!(valid,"最多支持两级专题，不能循环嵌套");
            }
            sqlx::query("INSERT INTO notebook_topics VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,parent=excluded.parent,template=excluded.template,words=excluded.words")
                .bind(topic.id).bind(topic.name.trim()).bind(topic.parent).bind(topic.template).bind(topic.words).execute(&mut *transaction).await?;
        }
        Some(Change::Remove{id}) => {
            sqlx::query("DELETE FROM notebook_topics WHERE id=?").bind(id).execute(&mut *transaction).await?;
        }
        Some(Change::Assign{meetings,id}) => {
            for meeting in meetings {
                sqlx::query("DELETE FROM meeting_topics WHERE meeting=?").bind(&meeting).execute(&mut *transaction).await?;
                if !id.is_empty() {
                    sqlx::query("INSERT INTO meeting_topics VALUES (?,?)").bind(meeting).bind(&id).execute(&mut *transaction).await?;
                }
            }
        }
        None => {}
    }
    let topics:Vec<Topic> = sqlx::query_as("SELECT * FROM notebook_topics ORDER BY name").fetch_all(&mut *transaction).await?;
    let links:Vec<(String,String)> = sqlx::query_as("SELECT meeting,topic FROM meeting_topics").fetch_all(&mut *transaction).await?;
    let (global,automatic):(String,bool)=sqlx::query_as("SELECT words,auto_topic FROM review_preferences WHERE id=1")
        .fetch_optional(&mut *transaction).await?.unwrap_or_default();
    transaction.commit().await?;
    Ok(serde_json::json!({"topics":topics,"global":global,"automatic":automatic,"links":links.into_iter().collect::<std::collections::HashMap<_,_>>() }))
}

#[tauri::command]
pub async fn meeting_review(state: tauri::State<'_, AppState>, meeting_id:String, content:Option<String>) -> Result<Option<String>,String> {
    let pool=state.db_manager.pool();
    if let Some(data)=content {
        if data.len()>4_194_304 {return Err("校对记录过大".into());}
        if data.is_empty() {
            sqlx::query("DELETE FROM meeting_review WHERE meeting_id=?").bind(meeting_id).execute(pool).await.map_err(|error|error.to_string())?;
        } else {
            sqlx::query("INSERT OR REPLACE INTO meeting_review VALUES(?,?)").bind(meeting_id).bind(data).execute(pool).await.map_err(|error|error.to_string())?;
        }
        return Ok(None);
    }
    sqlx::query_scalar("SELECT content FROM meeting_review WHERE meeting_id=?").bind(meeting_id).fetch_optional(pool).await.map_err(|error|error.to_string())
}

#[tokio::test]
async fn topic_deletion_and_batch_rollback_preserve_notes() {
    let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::raw_sql("CREATE TABLE meetings(id TEXT PRIMARY KEY); CREATE TABLE transcripts(meeting_id TEXT); INSERT INTO meetings VALUES('note');").execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/20261215000000_notebooks.sql")).execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/20261215000001_meeting_review.sql")).execute(&pool).await.unwrap();
    assert_eq!(apply(&pool,None).await.unwrap()["automatic"],false);
    apply(&pool,Some(Change::Preferences{words:"全局词".into(),automatic:true})).await.unwrap();
    assert_eq!(apply(&pool,None).await.unwrap()["global"],"全局词");
    let save = |name:&str,parent:Option<&str>| Change::Save{topic:Topic{id:name.into(),name:name.into(),parent:parent.map(String::from),template:String::new(),words:String::new()}};
    apply(&pool,Some(save("root",None))).await.unwrap();
    apply(&pool,Some(save("child",Some("root")))).await.unwrap();
    assert!(apply(&pool,Some(save("root",Some("child")))).await.is_err());
    apply(&pool,Some(Change::Assign{meetings:vec!["note".into()],id:"root".into()})).await.unwrap();
    assert!(apply(&pool,Some(Change::Assign{meetings:vec!["note".into(),"missing".into()],id:"child".into()})).await.is_err());
    assert_eq!(apply(&pool,None).await.unwrap()["links"]["note"],"root");
    let result=apply(&pool,Some(Change::Remove{id:"root".into()})).await.unwrap();
    assert!(result["topics"][0]["parent"].is_null());
    assert_eq!(result["links"],serde_json::json!({}));
    assert_eq!(sqlx::query_scalar::<_,String>("SELECT id FROM meetings").fetch_one(&pool).await.unwrap(),"note");
}
