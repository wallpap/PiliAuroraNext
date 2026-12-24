use super::*;

// Keep omissions distinct from defaults, so partial Flutter imports only
// replace settings actually present in the selected document.
#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DanmakuPreferences {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_show_danmaku: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_show_area: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_opacity: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_font_scale: Option<f64>,
    #[serde(rename = "danmakuFontScaleFS", skip_serializing_if = "Option::is_none")]
    pub danmaku_font_scale_fs: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_line_height: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_weight: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_width: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_massive_mode: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_fixed_v: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_static2_scroll: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_duration: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_static_duration: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_block_type: Option<Vec<u8>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_weight: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub merge_danmaku: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub merge_danmaku_scale: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub merge_danmaku_threshold: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub merge_danmaku_log_base: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pip_no_danmaku: Option<bool>,
}

impl DanmakuPreferences {
    pub fn validate(&self) -> Result<()> {
        if self.font_weight.is_some_and(|weight| weight > 8) {
            return Err("弹幕字体粗细超出范围".into());
        }
        for (value, min, max) in [
            (self.merge_danmaku_log_base, 2.0, 20.0),
            (self.stroke_width, 0.0, 5.0),
            (self.danmaku_show_area, 0.1, 1.0),
            (self.danmaku_opacity, 0.0, 1.0),
            (self.danmaku_font_scale, 0.5, 2.5),
            (self.danmaku_font_scale_fs, 0.5, 2.5),
            (self.danmaku_line_height, 1.0, 3.0),
            (self.danmaku_duration, 1.0, 50.0),
            (self.danmaku_static_duration, 1.0, 50.0),
        ] {
            if value.is_some_and(|v| !(min..=max).contains(&v)) {
                return Err("弹幕显示设置超出范围".into());
            }
        }
        if self
            .merge_danmaku_threshold
            .is_some_and(|n| !(2..=50).contains(&n))
            || self.danmaku_weight.is_some_and(|n| n > 11)
            || self.danmaku_block_type.as_ref().is_some_and(|types| {
                types.len() > 5 || types.iter().any(|mode| !matches!(mode, 2 | 4..=7))
            })
        {
            return Err("弹幕过滤条件无效".into());
        }
        Ok(())
    }

    pub(super) fn values(&self) -> serde_json::Map<String, Value> {
        match json!(self) {
            Value::Object(map) => map,
            _ => unreachable!("preferences serialize as an object"),
        }
    }

    pub(super) fn merge(&mut self, next: Self) {
        self.enable_show_danmaku = next.enable_show_danmaku.or(self.enable_show_danmaku);
        self.danmaku_show_area = next.danmaku_show_area.or(self.danmaku_show_area);
        self.danmaku_opacity = next.danmaku_opacity.or(self.danmaku_opacity);
        self.danmaku_font_scale = next.danmaku_font_scale.or(self.danmaku_font_scale);
        self.danmaku_font_scale_fs = next.danmaku_font_scale_fs.or(self.danmaku_font_scale_fs);
        self.danmaku_line_height = next.danmaku_line_height.or(self.danmaku_line_height);
        self.font_weight = next.font_weight.or(self.font_weight);
        self.stroke_width = next.stroke_width.or(self.stroke_width);
        self.danmaku_massive_mode = next.danmaku_massive_mode.or(self.danmaku_massive_mode);
        self.danmaku_fixed_v = next.danmaku_fixed_v.or(self.danmaku_fixed_v);
        self.danmaku_static2_scroll = next.danmaku_static2_scroll.or(self.danmaku_static2_scroll);
        self.danmaku_duration = next.danmaku_duration.or(self.danmaku_duration);
        self.danmaku_static_duration = next
            .danmaku_static_duration
            .or(self.danmaku_static_duration);
        if next.danmaku_block_type.is_some() {
            self.danmaku_block_type = next.danmaku_block_type;
        }
        self.danmaku_weight = next.danmaku_weight.or(self.danmaku_weight);
        self.merge_danmaku = next.merge_danmaku.or(self.merge_danmaku);
        self.merge_danmaku_scale = next.merge_danmaku_scale.or(self.merge_danmaku_scale);
        self.merge_danmaku_threshold = next
            .merge_danmaku_threshold
            .or(self.merge_danmaku_threshold);
        self.merge_danmaku_log_base = next.merge_danmaku_log_base.or(self.merge_danmaku_log_base);
        self.pip_no_danmaku = next.pip_no_danmaku.or(self.pip_no_danmaku);
    }
}
