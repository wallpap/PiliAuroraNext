use super::*;

#[cfg(test)]
mod tests;

// Keep the wire polarity out of the switches. Only known, binary settings
// can round-trip. A missing value must never be interpreted as public.
fn enabled_value(key: &str) -> Option<u64> {
    match key {
        "fav_video" | "bangumi" | "comic" | "coins_video" | "likes_video" | "played_game"
        | "dress_up" | "live_playback" | "charge_video" | "lesson_video" => Some(1),
        "disable_following"
        | "disable_show_fans"
        | "close_space_medal"
        | "only_show_wearing"
        | "disable_show_school" => Some(0),
        _ => None,
    }
}

fn settings(data: &Value, mid: &str) -> Result<Value> {
    check_target(data, mid)?;
    let privacy = data["privacy"].as_object().ok_or("空间设置响应不完整")?;
    let mut values = serde_json::Map::new();
    for (key, value) in privacy {
        if let (Some(enabled), Some(flag @ 0..=1)) = (enabled_value(key), value.as_u64()) {
            values.insert(key.clone(), Value::Bool(flag == enabled));
        }
    }
    if values.is_empty() {
        return Err("未读取到可用的空间设置".into());
    }
    Ok(Value::Object(values))
}

impl Catalog {
    pub(in crate::vod) fn space_privacy(&self, mid: &str, revision: u32) -> Result<Value> {
        let account = self.space_owner(mid, revision)?;
        let result = self.get_data_for("/x/space/setting/app", &[("mid", mid)], Some(&account));
        self.check_role(Role::Main, Some(revision))?;
        settings(&result?, mid)
    }

    pub(in crate::vod) fn save_space_privacy(
        &self,
        mid: &str,
        revision: u32,
        values: &BTreeMap<String, bool>,
    ) -> Result<Value> {
        let _guard = self
            .space_privacy_write
            .try_lock()
            .map_err(|_| "正在保存空间设置")?;
        let account = self.space_owner(mid, revision)?;
        if values.is_empty() {
            return Err("没有要保存的空间设置".into());
        }
        let mut fields = Vec::with_capacity(values.len());
        for (key, &checked) in values {
            let enabled = enabled_value(key).ok_or("空间设置项无效")?;
            let value = if u64::from(checked) == enabled {
                "1"
            } else {
                "0"
            };
            fields.push((key.as_str(), value));
        }
        let path = csrf_path("/x/space/privacy/batch/modify", &account)?;
        let result = self.post_data_for(&path, &fields, &account);
        self.check_role(Role::Main, Some(revision))?;
        Ok(save_receipt(result))
    }
}
