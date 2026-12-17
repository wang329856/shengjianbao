use crate::state::AppState;
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};

#[derive(Serialize, FromRow)]
pub struct Memory {
    id: i64,
    kind: String,
    body: String,
    owner: Option<String>,
    due: Option<String>,
    source: Option<String>,
    title: Option<String>,
    date: Option<String>,
    archived: bool,
    pinned: bool,
    revision: i64,
    updated: String,
}

#[derive(Deserialize)]
pub struct Entry {
    kind: String,
    body: String,
    owner: Option<String>,
    due: Option<String>,
}

impl Entry {
    fn validate(&self) -> Result<()> {
        ensure!(matches!(self.kind.as_str(), "background" | "decision" | "question" | "task" | "term"), "未知记忆类型");
        ensure!((1..=320).contains(&self.body.trim().chars().count()) && !self.body.contains('\0'), "记忆内容应为 1 至 320 字");
        if let Some(owner) = &self.owner {
            ensure!(self.kind == "task" && (1..=60).contains(&owner.trim().chars().count()), "负责人无效");
        }
        if let Some(due) = &self.due {
            ensure!(self.kind == "task" && due.len() == 10 && chrono::NaiveDate::parse_from_str(due, "%Y-%m-%d").is_ok(), "截止日期无效");
        }
        Ok(())
    }
}

#[derive(Deserialize)]
pub struct Proposal {
    source: Option<String>,
    entry: Entry,
    replaces: Option<(i64, i64)>,
}

#[derive(Deserialize)]
#[serde(tag = "action")]
pub enum Change {
    Batch { items: Vec<Proposal> },
    Add { source: Option<String>, entries: Vec<Entry> },
    Edit { id: i64, revision: i64, entry: Entry, archived: bool, pinned: bool },
    Delete { id: i64, revision: i64 },
}

#[tauri::command]
pub async fn topic_memory(state: tauri::State<'_, AppState>, topic: String, change: Option<Change>) -> Result<Vec<Memory>, String> {
    apply(state.db_manager.pool(), &topic, change).await.map_err(|error| error.to_string())
}

async fn apply(pool: &SqlitePool, topic: &str, change: Option<Change>) -> Result<Vec<Memory>> {
    let mut transaction = pool.begin().await?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM notebook_topics WHERE id=?)")
        .bind(topic).fetch_one(&mut *transaction).await?;
    ensure!(exists, "专题已删除，请刷新");
    let change = match change {
        Some(Change::Add { source, entries }) => {
            ensure!((1..=12).contains(&entries.len()), "每次保存 1 至 12 条");
            Some(Change::Batch { items: entries.into_iter().map(|entry| Proposal {
                source: source.clone(), entry, replaces: None,
            }).collect() })
        }
        other => other,
    };
    match change {
        Some(Change::Batch { items }) => {
            ensure!((1..=240).contains(&items.len()), "每批最多保存 240 条");
            for Proposal { source, entry, replaces } in items {
                entry.validate()?;
                if let Some(meeting) = &source {
                    let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM meeting_topics WHERE meeting=? AND topic=?)")
                        .bind(meeting).bind(topic).fetch_one(&mut *transaction).await?;
                    ensure!(valid, "会议已移出该专题，请重新选择来源");
                }
                if let Some((id, revision)) = replaces {
                    let result = sqlx::query("UPDATE topic_memory SET archived=1,pinned=0,revision=revision+1,updated=CURRENT_TIMESTAMP WHERE id=? AND topic=? AND revision=? AND kind=? AND archived=0")
                        .bind(id).bind(topic).bind(revision).bind(&entry.kind).execute(&mut *transaction).await?;
                    ensure!(result.rows_affected()==1, "合并目标已变更或被重复选择，请重新核对");
                }
                let result = sqlx::query("INSERT INTO topic_memory(topic,source,kind,body,owner,due) VALUES(?,?,?,?,?,?) ON CONFLICT(topic,kind,body) DO NOTHING")
                    .bind(topic).bind(source).bind(entry.kind).bind(entry.body.trim()).bind(entry.owner).bind(entry.due).execute(&mut *transaction).await?;
                ensure!(result.rows_affected()==1, "记忆重复，请检查已归档内容。本次未写入");
            }
        }
        Some(Change::Add { .. }) => unreachable!(),
        Some(Change::Edit { id, revision, entry, archived, pinned }) => {
            entry.validate()?;
            let result = sqlx::query("UPDATE OR IGNORE topic_memory SET kind=?,body=?,owner=?,due=?,archived=?,pinned=?,revision=revision+1,updated=CURRENT_TIMESTAMP WHERE id=? AND topic=? AND revision=?")
                .bind(entry.kind).bind(entry.body.trim()).bind(entry.owner).bind(entry.due).bind(archived).bind(pinned && !archived)
                .bind(id).bind(topic).bind(revision).execute(&mut *transaction).await?;
            ensure!(result.rows_affected()==1, "记忆重复或已变更，请刷新");
        }
        Some(Change::Delete { id, revision }) => {
            let result = sqlx::query("DELETE FROM topic_memory WHERE id=? AND topic=? AND revision=?")
                .bind(id).bind(topic).bind(revision).execute(&mut *transaction).await?;
            ensure!(result.rows_affected()==1, "记忆已变更，请刷新");
        }
        None => {}
    }
    let rows = sqlx::query_as::<_, Memory>(
        "SELECT memory.*, meetings.title, meetings.created_at AS date FROM topic_memory memory
         LEFT JOIN meetings ON meetings.id=memory.source
         WHERE memory.topic=? ORDER BY archived, pinned DESC, updated DESC, memory.id DESC"
    ).bind(topic).fetch_all(&mut *transaction).await?;
    transaction.commit().await?;
    Ok(rows)
}

#[tokio::test]
async fn upgrade_scope_and_memory_lifecycle() {
    let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::raw_sql("CREATE TABLE meetings(id TEXT PRIMARY KEY, title TEXT, created_at TEXT); CREATE TABLE transcripts(meeting_id TEXT); INSERT INTO meetings VALUES ('m','会议','2026-12-01');").execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/20261215000000_notebooks.sql")).execute(&pool).await.unwrap();
    sqlx::raw_sql("INSERT INTO notebook_topics(id,name) VALUES ('a','甲'),('b','乙'); INSERT INTO meeting_topics VALUES('m','a');").execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/20261217000000_topic_memory.sql")).execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/20261217000001_topic_tasks.sql")).execute(&pool).await.unwrap();
    let entry = |body:&str| Entry {owner:None,due:None,kind:"task".into(),body:body.into()};
    let add = |source:Option<&str>,entries| Some(Change::Add {source:source.map(String::from),entries});
    let rows = apply(&pool,"a",add(Some("m"),vec![entry("核对")])).await.unwrap();
    assert_eq!(rows[0].title.as_deref(),Some("会议"));
    let id = rows[0].id;
    assert!(apply(&pool,"b",add(Some("m"),vec![entry("核对")])).await.is_err());
    assert!(apply(&pool,"a",add(None,vec![entry("一"),entry(" 核对 ")])).await.is_err());
    assert!(apply(&pool,"a",add(None,vec![entry(&"甲".repeat(321))])).await.is_err());
    let edit = || Some(Change::Edit{id,revision:1,entry:entry("核对清单"),archived:true,pinned:true});
    assert!(apply(&pool,"b",edit()).await.is_err());
    let rows = apply(&pool,"a",edit()).await.unwrap();
    assert_eq!(rows.len(),1);
    assert!(rows[0].archived && !rows[0].pinned);
    assert!(apply(&pool,"a",edit()).await.is_err());
    sqlx::query("UPDATE meeting_topics SET topic='b'").execute(&pool).await.unwrap();
    assert!(apply(&pool,"b",None).await.unwrap().is_empty());
    sqlx::query("DELETE FROM meetings").execute(&pool).await.unwrap();
    assert!(apply(&pool,"a",None).await.unwrap().is_empty());
    apply(&pool,"b",add(None,vec![entry("手写")])).await.unwrap();
    sqlx::query("DELETE FROM notebook_topics").execute(&pool).await.unwrap();
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM topic_memory").fetch_one(&pool).await.unwrap(),0);
}

#[tokio::test]
async fn batch_preserves_sources_and_rolls_back_stale_merges() {
    let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::raw_sql("CREATE TABLE meetings(id TEXT PRIMARY KEY,title TEXT,created_at TEXT); CREATE TABLE transcripts(meeting_id TEXT); INSERT INTO meetings VALUES('one','首场','2026-11-01'),('two','复盘','2026-12-01');").execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/20261215000000_notebooks.sql")).execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/20261217000000_topic_memory.sql")).execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/20261217000001_topic_tasks.sql")).execute(&pool).await.unwrap();
    sqlx::raw_sql("INSERT INTO notebook_topics(id,name) VALUES('a','项目'); INSERT INTO meeting_topics VALUES('one','a'),('two','a');").execute(&pool).await.unwrap();
    let item = |source:&str, body:&str, replaces| Proposal {source: Some(source.into()), replaces,
        entry: Entry {kind:"task".into(), body:body.into(), owner:Some("顾言".into()), due:Some("2026-12-18".into())}};
    let batch = |items| Some(Change::Batch{items});
    let rows = apply(&pool,"a",batch(vec![item("one","核对",None),item("two","签收",None)])).await.unwrap();
    let old = rows.iter().find(|row| row.body=="核对").unwrap();
    assert_eq!(old.due.as_deref(),Some("2026-12-18"));
    assert_eq!(old.owner.as_deref(),Some("顾言"));
    let merge = || item("two","重新核对",Some((old.id,1)));
    assert!(apply(&pool,"a",batch(vec![merge(),item("missing","通知",None)])).await.is_err());
    assert_eq!(apply(&pool,"a",None).await.unwrap().iter().filter(|row| !row.archived).count(),2);
    let merged = apply(&pool,"a",batch(vec![merge()])).await.unwrap();
    assert!(merged.iter().any(|row| row.archived && row.source.as_deref()==Some("one")));
    assert!(apply(&pool,"a",batch(vec![merge()])).await.is_err());
    let mut invalid = item("two","延期",None);
    invalid.entry.due=Some("2026-02-30".into());
    assert!(apply(&pool,"a",batch(vec![invalid])).await.is_err());
}
