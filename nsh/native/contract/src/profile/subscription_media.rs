use super::*;

// Installation-local, never included in the exported settings or account backup.
pub(super) type Hidden = BTreeMap<String, BTreeSet<u64>>;

impl Profile {
    fn hidden_owner(&self, revision: u32) -> Result<(String, bool)> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        if snapshot.role_revisions[Role::Main as usize] != revision {
            return Err("主账号已变更，请刷新订阅".into());
        }
        let owner = snapshot.account(Role::Main).ok_or("请先设置主账号")?;
        Ok((
            owner.uid().to_owned(),
            snapshot.preferences.hide_invalid_subscription_videos == Some(true),
        ))
    }

    fn load_hidden<'a>(&self, cache: &'a mut Option<Hidden>) -> Result<&'a Hidden> {
        if cache.is_none() {
            *cache = Some(match self.storage.read(Document::SubscriptionMedia)? {
                Some(bytes) => {
                    serde_json::from_slice(&bytes).map_err(|_| "订阅隐藏记录格式无效")?
                }
                None => Hidden::default(),
            });
        }
        Ok(cache.as_ref().expect("subscription media loaded"))
    }

    pub(crate) fn hidden_media(&self, revision: u32, key: &str) -> Result<BTreeSet<u64>> {
        let (owner, enabled) = self.hidden_owner(revision)?;
        if !enabled {
            return Ok(BTreeSet::new());
        }
        let mut cache = self
            .subscription_media
            .lock()
            .map_err(|_| "无法读取订阅隐藏记录")?;
        let current = self.load_hidden(&mut cache)?;
        Ok(current
            .get(&format!("{owner}:{key}"))
            .cloned()
            .unwrap_or_default())
    }

    // Replace instead of appending: a later complete scan may find restored videos.
    pub(crate) fn store_hidden(&self, revision: u32, key: &str, ids: &[u64]) -> Result<usize> {
        let mut cache = self
            .subscription_media
            .lock()
            .map_err(|_| "无法保存订阅隐藏记录")?;
        let (owner, enabled) = self.hidden_owner(revision)?;
        if !enabled && !ids.is_empty() {
            return Err("隐藏失效视频已关闭".into());
        }
        let key = format!("{owner}:{key}");
        let current = self.load_hidden(&mut cache)?;
        let media: BTreeSet<_> = ids.iter().copied().collect();
        if current.get(&key) == Some(&media) || (media.is_empty() && !current.contains_key(&key)) {
            return Ok(0);
        }
        let mut next = current.clone();
        let added = media
            .iter()
            .filter(|id| !current.get(&key).is_some_and(|old| old.contains(id)))
            .count();
        if media.is_empty() {
            next.remove(&key);
        } else {
            next.insert(key, media);
        }
        let bytes = Zeroizing::new(serde_json::to_vec(&next).map_err(|_| "无法保存订阅隐藏记录")?);
        if bytes.len() > BACKUP_LIMIT {
            return Err("订阅隐藏记录超过本机容量".into());
        }
        self.storage.replace(Document::SubscriptionMedia, &bytes)?;
        *cache = Some(next);
        Ok(added)
    }
}
