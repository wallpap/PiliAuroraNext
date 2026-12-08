use std::ffi::c_void;

// The JVM resolves this static method by name. This call neither reads nor owns
// the JNI environment or class reference.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_MainActivity_negotiateVersion(
    _env: *mut c_void,
    _class: *mut c_void,
    requested: i32,
) -> i32 {
    u32::try_from(requested)
        .ok()
        .and_then(preview_contract::negotiate_version)
        .and_then(|version| i32::try_from(version).ok())
        .unwrap_or_default()
}
