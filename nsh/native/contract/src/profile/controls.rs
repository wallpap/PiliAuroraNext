use super::*;

// These keys belong to Flutter's setting partition. A missing key must survive
// import as an omission so it cannot overwrite an existing device preference.
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlPreferences {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_video_qa: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_audio_qa: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_quick_double: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_tap_dm: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_slide_volume_brightness: Option<bool>,
    #[serde(rename = "enableSlideFS", skip_serializing_if = "Option::is_none")]
    pub enable_slide_fs: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_shrink_video_size: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_screen_gesture_reverse: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_related_video: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_video_reply: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_bangumi_reply: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub horizontal_screen: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_screen_mode: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub use_relative_slide: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keyboard_control: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_auto_long_press_speed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_long_show_control: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_fs_lock_btn: Option<bool>,
    #[serde(rename = "showFSActionItem", skip_serializing_if = "Option::is_none")]
    pub show_fs_action_item: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_online_total: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_vertical_expand: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_auto_enter: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_auto_exit: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fast_for_backward_duration: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slider_offset: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub btm_progress_behavior: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_view_points: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_preference_v2: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inherit_subtitle_state: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_drag_subtitle: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_font_scale: Option<f64>,
    #[serde(
        rename = "subtitleFontScaleFS",
        skip_serializing_if = "Option::is_none"
    )]
    pub subtitle_font_scale_fs: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_font_weight: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_stroke_width: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_padding_h: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_padding_b: Option<u8>,
    #[serde(alias = "subtitleBgOpaticy", skip_serializing_if = "Option::is_none")]
    pub subtitle_bg_opacity: Option<f64>,
}

impl ControlPreferences {
    pub(super) fn validate(&self) -> Result<()> {
        if self.default_video_qa.is_some_and(|id| {
            !matches!(
                id,
                6 | 16 | 32 | 64 | 74 | 80 | 112 | 116 | 120 | 125 | 126 | 127 | 129
            )
        }) {
            return Err("默认画质无效".into());
        }
        if self.default_audio_qa.is_some_and(|id| {
            !matches!(
                id,
                30216 | 30232 | 30280 | 30250 | 30251 | 30255 | 100008..=100010
            )
        }) {
            return Err("默认音质无效".into());
        }
        if self.full_screen_mode.is_some_and(|mode| mode > 5) {
            return Err("全屏方向无效".into());
        }
        if self.btm_progress_behavior.is_some_and(|mode| mode > 3) {
            return Err("底部进度条显示方式无效".into());
        }
        if self.subtitle_preference_v2.is_some_and(|mode| mode > 3) {
            return Err("字幕选择偏好无效".into());
        }
        for (value, min, max) in [
            (self.subtitle_font_scale, 0.5, 2.5),
            (self.subtitle_font_scale_fs, 0.5, 2.5),
            (self.subtitle_bg_opacity, 0.0, 1.0),
            (self.subtitle_stroke_width, 0.0, 5.0),
        ] {
            if value.is_some_and(|n| !(min..=max).contains(&n)) {
                return Err("字幕显示设置超出范围".into());
            }
        }
        if self.subtitle_font_weight.is_some_and(|n| n > 8)
            || self.subtitle_padding_h.is_some_and(|n| n > 100)
            || self.subtitle_padding_b.is_some_and(|n| n > 200)
        {
            return Err("字幕字重或边距超出范围".into());
        }
        Ok(())
    }

    pub(super) fn values(&self) -> serde_json::Map<String, Value> {
        let Value::Object(map) = json!(self) else {
            unreachable!("preferences serialize as an object")
        };
        map
    }

    pub(super) fn merge(&mut self, next: Self) {
        self.default_video_qa = next.default_video_qa.or(self.default_video_qa);
        self.default_audio_qa = next.default_audio_qa.or(self.default_audio_qa);
        self.enable_tap_dm = next.enable_tap_dm.or(self.enable_tap_dm);
        self.enable_quick_double = next.enable_quick_double.or(self.enable_quick_double);
        self.enable_slide_volume_brightness = next
            .enable_slide_volume_brightness
            .or(self.enable_slide_volume_brightness);
        self.enable_shrink_video_size = next
            .enable_shrink_video_size
            .or(self.enable_shrink_video_size);
        self.enable_slide_fs = next.enable_slide_fs.or(self.enable_slide_fs);
        self.show_related_video = next.show_related_video.or(self.show_related_video);
        self.show_video_reply = next.show_video_reply.or(self.show_video_reply);
        self.show_bangumi_reply = next.show_bangumi_reply.or(self.show_bangumi_reply);
        self.horizontal_screen = next.horizontal_screen.or(self.horizontal_screen);
        self.full_screen_mode = next.full_screen_mode.or(self.full_screen_mode);
        self.full_screen_gesture_reverse = next
            .full_screen_gesture_reverse
            .or(self.full_screen_gesture_reverse);
        self.use_relative_slide = next.use_relative_slide.or(self.use_relative_slide);
        self.keyboard_control = next.keyboard_control.or(self.keyboard_control);
        self.enable_auto_long_press_speed = next
            .enable_auto_long_press_speed
            .or(self.enable_auto_long_press_speed);
        self.enable_long_show_control = next
            .enable_long_show_control
            .or(self.enable_long_show_control);
        self.show_fs_lock_btn = next.show_fs_lock_btn.or(self.show_fs_lock_btn);
        self.show_fs_action_item = next.show_fs_action_item.or(self.show_fs_action_item);
        self.enable_online_total = next.enable_online_total.or(self.enable_online_total);
        self.enable_vertical_expand = next.enable_vertical_expand.or(self.enable_vertical_expand);
        self.enable_auto_enter = next.enable_auto_enter.or(self.enable_auto_enter);
        self.enable_auto_exit = next.enable_auto_exit.or(self.enable_auto_exit);
        self.fast_for_backward_duration = next
            .fast_for_backward_duration
            .or(self.fast_for_backward_duration);
        self.slider_offset = next.slider_offset.or(self.slider_offset);
        self.btm_progress_behavior = next.btm_progress_behavior.or(self.btm_progress_behavior);
        self.show_view_points = next.show_view_points.or(self.show_view_points);
        self.subtitle_preference_v2 = next.subtitle_preference_v2.or(self.subtitle_preference_v2);
        self.inherit_subtitle_state = next.inherit_subtitle_state.or(self.inherit_subtitle_state);
        self.enable_drag_subtitle = next.enable_drag_subtitle.or(self.enable_drag_subtitle);
        self.subtitle_font_scale = next.subtitle_font_scale.or(self.subtitle_font_scale);
        self.subtitle_font_scale_fs = next.subtitle_font_scale_fs.or(self.subtitle_font_scale_fs);
        self.subtitle_font_weight = next.subtitle_font_weight.or(self.subtitle_font_weight);
        self.subtitle_stroke_width = next.subtitle_stroke_width.or(self.subtitle_stroke_width);
        self.subtitle_padding_h = next.subtitle_padding_h.or(self.subtitle_padding_h);
        self.subtitle_padding_b = next.subtitle_padding_b.or(self.subtitle_padding_b);
        self.subtitle_bg_opacity = next.subtitle_bg_opacity.or(self.subtitle_bg_opacity);
    }
}
