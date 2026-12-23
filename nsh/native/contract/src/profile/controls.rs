use super::*;

// These keys belong to Flutter's setting partition. A missing key must survive
// import as an omission so it cannot overwrite an existing device preference.
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlPreferences {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_quick_double: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_slide_volume_brightness: Option<bool>,
    #[serde(rename = "enableSlideFS", skip_serializing_if = "Option::is_none")]
    pub enable_slide_fs: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_screen_gesture_reverse: Option<bool>,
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
}

impl ControlPreferences {
    pub(super) fn validate(&self) -> Result<()> {
        if self.full_screen_mode.is_some_and(|mode| mode > 5) {
            return Err("全屏方向无效".into());
        }
        if self.btm_progress_behavior.is_some_and(|mode| mode > 3) {
            return Err("底部进度条显示方式无效".into());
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
        self.enable_quick_double = next.enable_quick_double.or(self.enable_quick_double);
        self.enable_slide_volume_brightness = next
            .enable_slide_volume_brightness
            .or(self.enable_slide_volume_brightness);
        self.enable_slide_fs = next.enable_slide_fs.or(self.enable_slide_fs);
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
        self.enable_vertical_expand = next.enable_vertical_expand.or(self.enable_vertical_expand);
        self.enable_auto_enter = next.enable_auto_enter.or(self.enable_auto_enter);
        self.enable_auto_exit = next.enable_auto_exit.or(self.enable_auto_exit);
        self.fast_for_backward_duration = next
            .fast_for_backward_duration
            .or(self.fast_for_backward_duration);
        self.slider_offset = next.slider_offset.or(self.slider_offset);
        self.btm_progress_behavior = next.btm_progress_behavior.or(self.btm_progress_behavior);
    }
}
