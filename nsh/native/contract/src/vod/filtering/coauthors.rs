use super::*;

const CACHE_LIMIT: usize = 256;

struct Entry {
    bvid: String,
    expires: Instant,
    mids: Arc<[u64]>,
}

#[derive(Default)]
pub(in crate::vod) struct Coauthors(Mutex<VecDeque<Entry>>);

impl Coauthors {
    // Cache public author identities, never the outcome for a particular blacklist.
    pub(super) fn cached(&self, bvid: &str) -> Option<Arc<[u64]>> {
        let mut cache = self.0.lock().ok()?;
        let index = cache.iter().position(|entry| entry.bvid == bvid)?;
        let entry = cache.remove(index)?;
        if entry.expires <= Instant::now() {
            return None;
        }
        let mids = entry.mids.clone();
        cache.push_back(entry);
        Some(mids)
    }

    fn remember(&self, bvid: &str, mids: Arc<[u64]>) {
        let Ok(mut cache) = self.0.lock() else {
            return;
        };
        let ttl = if mids.is_empty() { 60 } else { 3600 };
        cache.retain(|entry| entry.bvid != bvid);
        if cache.len() >= CACHE_LIMIT {
            cache.pop_front();
        }
        cache.push_back(Entry {
            bvid: bvid.to_owned(),
            expires: Instant::now() + Duration::from_secs(ttl),
            mids,
        });
    }
}

fn authors(bvid: &str, data: &Value) -> Arc<[u64]> {
    if data["bvid"].as_str() != Some(bvid) {
        return Arc::default();
    }
    let mut mids: Vec<_> = staff(data).collect();
    if !mids.is_empty() {
        mids.extend(blacklist::uid(&data["owner"]["mid"]));
    }
    mids.into()
}

impl Catalog {
    pub(in crate::vod) fn check_authors(&self, bvid: &str, revision: u32) -> Result<bool> {
        if !valid_bvid(bvid) {
            return Err("合作视频标识无效".into());
        }
        let scope = self.discovery_account();
        let current = scope
            .as_ref()
            .filter(|s| s.main.revision == revision && s.filter && s.cooperative)
            .ok_or("合作作者过滤设置或主账号已变更")?;
        let account = current.main.credentials.as_deref().ok_or("请指定主账号")?;
        let mids = match self.coauthors.cached(bvid) {
            Some(mids) => mids,
            None => {
                let session = self.role_account(Role::Main);
                if role_revision(&session) != Some(revision) {
                    return Err("主账号已变更，请刷新".into());
                }
                let result = self.signed_role(
                    "/x/web-interface/wbi/view",
                    &[("bvid", bvid)],
                    Role::Main,
                    &session,
                );
                self.check_discovery_account(&scope)?;
                // A failed lookup falls back to the known uploader for one minute.
                let mids = result.map(|data| authors(bvid, &data)).unwrap_or_default();
                self.coauthors.remember(bvid, mids.clone());
                mids
            }
        };
        let blocked = self.blocked_authors(revision, account);
        self.check_discovery_account(&scope)?;
        Ok(mids.iter().any(|mid| blocked.contains(mid)))
    }
}
