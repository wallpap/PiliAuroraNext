use super::*;
use crate::vod::replies::archive;

// The runtime guard serializes archive edits with account and preference changes.
// Native rows are sanitized server echoes. Imported rows retain their original
// ReplyInfo for export and are projected into the same UI shape on read.
impl Profile {
    pub(crate) fn record_reply(&self, revision: u32, item: Value) -> Result<()> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        if snapshot.preferences.save_reply == Some(false) {
            return Ok(());
        }
        let owner = reply_owner(snapshot, revision)?;
        if item["ownUid"] != owner.uid() {
            return Err("评论作者与主账号不符".into());
        }
        let mut replies = self.read_replies()?;
        replies.retain(|row| row["ownUid"] != owner.uid() || row["id"] != item["id"]);
        replies.insert(0, item);
        self.write_replies(&replies)
    }

    pub(super) fn saved_replies(
        &self,
        snapshot: &Snapshot,
        revision: u32,
        remove: Option<&str>,
        clear: bool,
    ) -> Result<Value> {
        let owner = reply_owner(snapshot, revision)?;
        if remove.is_some_and(|id| clear || !valid_uid(id)) {
            return Err("评论记录操作无效".into());
        }
        let mut replies = self.read_replies()?;
        let before = replies.len();
        if clear || remove.is_some() {
            replies.retain(|row| {
                row["ownUid"] != owner.uid() || (!clear && row["id"].as_str() != remove)
            });
        }
        let items = display(&replies, owner.uid())?;
        if replies.len() != before {
            self.write_replies(&replies)?;
        }
        Ok(items)
    }

    pub(super) fn export_replies(&self, snapshot: &Snapshot, revision: u32) -> Result<Vec<u8>> {
        let owner = reply_owner(snapshot, revision)?;
        let replies = self.read_replies()?;
        let entries = owned(&replies, owner.uid())
            .into_iter()
            .map(|row| match row.get("flutter") {
                Some(entry) => Ok(entry.clone()),
                None => archive::encode(row),
            })
            .collect::<Result<Vec<_>>>()?;
        let bytes = serde_json::to_vec(&entries).map_err(|_| "无法导出评论记录")?;
        if bytes.len() > BACKUP_LIMIT {
            return Err("评论记录超过 2 MiB".into());
        }
        Ok(bytes)
    }

    pub(super) fn merge_replies(
        &self,
        snapshot: &Snapshot,
        revision: u32,
        rows: &BTreeMap<String, Value>,
    ) -> Result<Value> {
        let owner = reply_owner(snapshot, revision)?;
        // Re-read under the runtime lock so a reply saved after preview survives the merge.
        let mut replies = self.read_replies()?;
        replies.retain(|row| {
            row["ownUid"] != owner.uid()
                || !row["id"].as_str().is_some_and(|id| rows.contains_key(id))
        });
        replies.extend(rows.values().cloned());
        let items = display(&replies, owner.uid())?;
        self.write_replies(&replies)?;
        Ok(items)
    }

    fn read_replies(&self) -> Result<Vec<Value>> {
        match self.storage.read(Document::SavedReplies)? {
            Some(bytes) => serde_json::from_slice(&bytes).map_err(|_| "评论记录格式无效".into()),
            None => Ok(Vec::new()),
        }
    }

    fn write_replies(&self, replies: &[Value]) -> Result<()> {
        let bytes = Zeroizing::new(serde_json::to_vec(replies).map_err(|_| "无法保存评论记录")?);
        if bytes.len() > BACKUP_LIMIT {
            return Err("评论记录超过本机容量".into());
        }
        self.storage.replace(Document::SavedReplies, &bytes)
    }
}

fn owned<'a>(replies: &'a [Value], uid: &str) -> Vec<&'a Value> {
    let mut rows: Vec<_> = replies.iter().filter(|row| row["ownUid"] == uid).collect();
    rows.sort_by_key(|row| std::cmp::Reverse(row["created"].as_u64()));
    rows
}

fn display(replies: &[Value], uid: &str) -> Result<Value> {
    let mut items = Vec::new();
    for row in owned(replies, uid) {
        if let Some(entry) = row.get("flutter") {
            let (_, item) = archive::decode(entry, uid)?
                .filter(|(id, _)| row["id"] == *id)
                .ok_or("评论记录与当前账号或评论标识不符")?;
            items.push(item);
        } else {
            items.push(row.clone());
        }
    }
    Ok(Value::Array(items))
}

pub(super) fn decode(snapshot: &Snapshot, revision: u32, entries: &[Value]) -> Result<Backup> {
    let owner = reply_owner(snapshot, revision)?;
    let count = entries.len();
    let mut rows = BTreeMap::new();
    for entry in entries {
        if let Some((id, row)) = archive::decode(entry, owner.uid())? {
            let record =
                json!({"id":id, "ownUid":owner.uid(), "created":row["created"], "flutter":entry});
            rows.insert(id, record);
        }
    }
    if rows.is_empty() {
        return Err("没有当前主账号可导入的评论记录".into());
    }
    Ok(Backup::Replies {
        revision,
        skipped: count - rows.len(),
        rows,
    })
}

fn reply_owner(snapshot: &Snapshot, revision: u32) -> Result<Arc<Credentials>> {
    if snapshot.role_revisions[Role::Main as usize] != revision {
        return Err("主账号已变更，请刷新评论记录".into());
    }
    snapshot
        .account(Role::Main)
        .ok_or_else(|| "请先设置主账号".into())
}
