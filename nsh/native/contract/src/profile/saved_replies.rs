use super::*;
use crate::vod::replies::archive;

// The runtime guard serializes archive edits with account and preference changes.
// Each record is a sanitized Comment from the server echo plus its subject.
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
        if clear || remove.is_some() {
            let before = replies.len();
            replies.retain(|row| {
                row["ownUid"] != owner.uid() || (!clear && row["id"].as_str() != remove)
            });
            if replies.len() != before {
                self.write_replies(&replies)?;
            }
        }
        Ok(Value::Array(owned(replies, owner.uid())))
    }

    pub(super) fn export_replies(&self, snapshot: &Snapshot, revision: u32) -> Result<Vec<u8>> {
        let owner = reply_owner(snapshot, revision)?;
        let rows = owned(self.read_replies()?, owner.uid());
        let entries = rows
            .iter()
            .map(archive::encode)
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
        self.write_replies(&replies)?;
        Ok(Value::Array(owned(replies, owner.uid())))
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

fn owned(mut replies: Vec<Value>, uid: &str) -> Vec<Value> {
    replies.retain(|row| row["ownUid"] == uid);
    replies.sort_by_key(|row| std::cmp::Reverse(row["created"].as_u64()));
    replies
}

pub(super) fn decode(snapshot: &Snapshot, revision: u32, entries: &[Value]) -> Result<Backup> {
    let owner = reply_owner(snapshot, revision)?;
    let count = entries.len();
    let mut rows = BTreeMap::new();
    for entry in entries {
        if let Some((id, row)) = archive::decode(entry, owner.uid())? {
            rows.insert(id, row);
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
