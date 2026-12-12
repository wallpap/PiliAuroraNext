use serde_json::json;

use super::{library::MutationError, *};

#[cfg(test)]
mod tests;

pub(super) fn coin_limit(copyright: &Value) -> Option<u8> {
    match copyright.as_u64() {
        Some(1) => Some(2), // Original submission
        Some(2) => Some(1), // Repost
        _ => None,
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
pub struct Snapshot {
    like: bool,
    coin: u8,
    favorite: bool,
}

impl Snapshot {
    fn complete(self) -> bool {
        self.like && self.coin > 0 && self.favorite
    }

    fn result(self, state: &str) -> Value {
        json!({"state":state, "snapshot":self})
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Request {
    Read,
    Like {
        liked: bool,
    },
    #[serde(rename_all = "camelCase")]
    Coin {
        expected: Snapshot,
        limit: u8,
        amount: u8,
        with_like: bool,
    },
    Triple {
        expected: Snapshot,
        limit: u8,
    },
}

impl Catalog {
    pub(super) fn video_reaction(
        &self,
        aid: &str,
        revision: u32,
        request: Request,
    ) -> Result<Value> {
        if !positive_id(aid) {
            return Err("视频标识无效".into());
        }
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请重新打开视频".into());
        }
        // Reopening the same video cannot read through an earlier write. Unrelated videos
        // and new credentials need not wait for it. Never hold the set lock over HTTP.
        let key = (revision, aid.parse::<u64>().map_err(|_| "视频标识无效")?);
        let writing = !matches!(request, Request::Read);
        let writes = || self.reaction_writes.lock().map_err(|_| "无法获取互动状态");
        {
            let mut active = writes()?;
            if active.contains(&key) {
                return Err("互动处理中，请稍后刷新".into());
            }
            if writing {
                active.insert(key);
            }
        }
        let result = self.react(aid, revision, &account, request);
        if writing && let Ok(mut active) = writes() {
            active.remove(&key);
        }
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Err(message) if writing => Ok(json!({"state":"rejected", "message":message})),
            result => result,
        }
    }

    fn react(
        &self,
        aid: &str,
        revision: u32,
        account: &Credentials,
        request: Request,
    ) -> Result<Value> {
        let _favorite = if matches!(request, Request::Triple { .. }) {
            Some(
                self.favorite_write
                    .try_lock()
                    .map_err(|_| "正在保存收藏，请稍后再试")?,
            )
        } else {
            None
        };
        let data = self.get_data_for(
            "/x/web-interface/archive/relation",
            &[("aid", aid)],
            Some(account),
        );
        self.check_role(Role::Main, Some(revision))?;
        let before: Snapshot = serde_json::from_value(data?).map_err(|_| "视频互动状态不完整")?;
        if before.coin > 2 {
            return Err("视频投币记录无效".into());
        }
        if matches!(request, Request::Read) {
            return Ok(before.result("current"));
        }
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let result = apply(request, before, |path, fields| {
            let mut params = vec![("aid", aid), ("csrf", csrf)];
            params.extend_from_slice(fields);
            self.check_role(Role::Main, Some(revision))
                .map_err(MutationError::Rejected)?;
            self.post_data_for(path, &params, account)
        });
        Ok(match result {
            Ok(receipt) => receipt,
            Err(MutationError::Rejected(message)) => json!({"state":"rejected", "message":message}),
            Err(MutationError::Unknown) => json!({"state":"unknown"}),
        })
    }
}

// The user's confirmation belongs to the snapshot they saw. A changed snapshot
// requires a new decision, never a second POST or a reduced amount behind their back.
fn apply(
    request: Request,
    mut before: Snapshot,
    post: impl FnOnce(&str, &[(&str, &str)]) -> std::result::Result<Value, MutationError>,
) -> std::result::Result<Value, MutationError> {
    match request {
        Request::Read => unreachable!("read does not require write credentials"),
        Request::Like { liked } => {
            if before.like != liked {
                post(
                    "/x/web-interface/archive/like",
                    &[("like", if liked { "1" } else { "2" })],
                )?;
                before.like = liked;
            }
            Ok(before.result("confirmed"))
        }
        Request::Coin {
            expected,
            limit,
            amount,
            with_like,
        } => {
            if expected != before {
                return Ok(before.result("changed"));
            }
            if !(1..=2).contains(&limit)
                || !(1..=2).contains(&amount)
                || before.coin + amount > limit
            {
                return Err(MutationError::Rejected("超出该视频的投币上限".into()));
            }
            let data = post(
                "/x/web-interface/coin/add",
                &[
                    ("multiply", if amount == 1 { "1" } else { "2" }),
                    ("select_like", if with_like { "1" } else { "0" }),
                ],
            )?;
            before.coin += amount;
            if with_like && !before.like {
                before.like = data["like"].as_bool().unwrap_or(false);
                if !before.like {
                    return Ok(before.result("partial"));
                }
            }
            Ok(before.result("confirmed"))
        }
        Request::Triple { expected, limit } => {
            if before != expected || before.complete() {
                return Ok(before.result("changed"));
            }
            if !(1..=2).contains(&limit) || before.coin > limit {
                return Err(MutationError::Rejected("请重新核对投币上限".into()));
            }
            let data = post(
                "/x/web-interface/archive/like/triple",
                &[
                    ("eab_x", "2"),
                    ("ramval", "0"),
                    ("source", "web_normal"),
                    ("ga", "1"),
                    ("spmid", "333.788.0.0"),
                    ("statistics", r#"{"appId":100,"platform":5}"#),
                ],
            )?;
            triple_receipt(before, limit, &data).ok_or(MutationError::Unknown)
        }
    }
}

fn triple_receipt(mut before: Snapshot, limit: u8, data: &Value) -> Option<Value> {
    // Triple reports which steps succeeded, not the user's total membership or coin count.
    before.like |= data["like"].as_bool()?;
    before.favorite |= data["fav"].as_bool()?;
    let charged = data["coin"].as_bool()?;
    let amount = match &data["multiply"] {
        Value::Null if !charged => 0,
        value => value.as_u64().filter(|amount| *amount <= 2)? as u8,
    };
    if charged {
        before.coin = before.coin.checked_add(amount).filter(|n| *n <= limit)?;
    }
    Some(before.result(if before.complete() {
        "confirmed"
    } else {
        "partial"
    }))
}
