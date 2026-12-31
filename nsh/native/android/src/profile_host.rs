use std::{
    ptr,
    sync::{Arc, LazyLock, OnceLock},
};

use jni::{
    JNIEnv, JavaVM,
    objects::{GlobalRef, JByteArray, JClass, JObject, JString, JValue},
    sys::{jbyteArray, jstring},
};
use preview_contract::downloads;
use preview_contract::profile::diagnostics::Counters;
use preview_contract::profile::{BACKUP_LIMIT, Document, Kind, Profile, Result, Storage};
use serde_json::{Value, json};
use zeroize::Zeroizing;

static PROFILE: OnceLock<Arc<Profile>> = OnceLock::new();
pub(super) static DOWNLOADS: LazyLock<Arc<downloads::Library>> = LazyLock::new(Arc::default);

struct Vault {
    vm: JavaVM,
    profile: GlobalRef,
    searches: GlobalRef,
    subscriptions: GlobalRef,
    replies: GlobalRef,
    diagnostics: GlobalRef,
}

impl Vault {
    fn file(&self, document: Document) -> &JObject<'_> {
        match document {
            Document::Profile => self.profile.as_obj(),
            Document::SearchHistory => self.searches.as_obj(),
            Document::SubscriptionMedia => self.subscriptions.as_obj(),
            Document::SavedReplies => self.replies.as_obj(),
            Document::Diagnostics => self.diagnostics.as_obj(),
        }
    }

    fn counters(&self) -> Option<Counters> {
        let status = std::fs::read_to_string("/proc/self/status").ok()?;
        let rss = status
            .lines()
            .find_map(|line| line.strip_prefix("VmRSS:"))?;
        let resident_bytes = rss.split_whitespace().next()?.parse::<u64>().ok()? * 1024;
        let mut env = self.vm.attach_current_thread().ok()?;
        let result = env
            .call_static_method("android/os/Process", "getElapsedCpuTime", "()J", &[])
            .and_then(|value| value.j());
        let cpu_ms = vault_result(&mut env, result).ok()?.try_into().ok()?;
        Some(Counters {
            cpu_ms,
            resident_bytes,
        })
    }
}

impl Storage for Vault {
    fn read(&self, document: Document) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let mut env = self
            .vm
            .attach_current_thread()
            .map_err(|_| "无法打开 Android 安全存储")?;
        let value = env
            .call_method(self.file(document), "read", "()[B", &[])
            .and_then(|value| value.l());
        let object = vault_result(&mut env, value)?;
        if object.is_null() {
            return Ok(None);
        }
        let array = JByteArray::from(object);
        let bytes = env.convert_byte_array(&array);
        if let Ok(length) = env.get_array_length(&array) {
            let _ = env.set_byte_array_region(&array, 0, &vec![0; length as usize]);
        }
        let _ = env.delete_local_ref(array);
        Ok(Some(Zeroizing::new(vault_result(&mut env, bytes)?)))
    }

    fn replace(&self, document: Document, plaintext: &[u8]) -> Result<()> {
        let mut env = self
            .vm
            .attach_current_thread()
            .map_err(|_| "无法打开 Android 安全存储")?;
        let bytes = env.byte_array_from_slice(plaintext);
        let bytes = vault_result(&mut env, bytes)?;
        let value = env.call_method(
            self.file(document),
            "write",
            "([B)V",
            &[JValue::Object(bytes.as_ref())],
        );
        let _ = env.delete_local_ref(bytes);
        vault_result(&mut env, value).map(|_| ())
    }
}

fn vault_result<T>(env: &mut JNIEnv<'_>, result: jni::errors::Result<T>) -> Result<T> {
    result.map_err(|_| {
        let _ = env.exception_clear();
        "Android 无法读取或保存本机数据".to_owned()
    })
}

pub fn profile() -> Result<&'static Arc<Profile>> {
    PROFILE.get().ok_or_else(|| "本机数据尚未初始化".to_owned())
}

fn kind(env: &mut JNIEnv<'_>, input: &JString<'_>) -> Result<Kind> {
    let name: String = env
        .get_string(input)
        .map_err(|_| "无法读取备份类型")?
        .into();
    if name.starts_with('{') {
        serde_json::from_str(&name)
    } else {
        serde_json::from_value(Value::String(name))
    }
    .map_err(|_| "备份类型无效".into())
}

fn respond(env: &JNIEnv<'_>, result: Result<Value>) -> jstring {
    let response = match result {
        Ok(data) => json!({ "data": data }),
        Err(error) => json!({ "error": error }),
    };
    env.new_string(response.to_string())
        .map_or(ptr::null_mut(), JString::into_raw)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_ProfileHost_initialize(
    env: JNIEnv<'_>,
    _class: JClass<'_>,
    profile: JObject<'_>,
    searches: JObject<'_>,
    subscriptions: JObject<'_>,
    replies: JObject<'_>,
    diagnostics: JObject<'_>,
) {
    if PROFILE.get().is_none()
        && let (Ok(vm), Ok(profile), Ok(searches), Ok(subscriptions), Ok(replies), Ok(diagnostics)) = (
            env.get_java_vm(),
            env.new_global_ref(&profile),
            env.new_global_ref(&searches),
            env.new_global_ref(&subscriptions),
            env.new_global_ref(&replies),
            env.new_global_ref(&diagnostics),
        )
    {
        let _ = PROFILE.set(Arc::new(Profile::with_sampler(
            Vault {
                vm,
                profile,
                searches,
                subscriptions,
                replies,
                diagnostics,
            },
            Vault::counters,
        )));
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_ProfileHost_request(
    mut env: JNIEnv<'_>,
    _class: JClass<'_>,
    command: JString<'_>,
) -> jstring {
    let result = (|| {
        let request: String = env
            .get_string(&command)
            .map_err(|_| "无法读取账号请求")?
            .into();
        let command = serde_json::from_str(&request).map_err(|_| "账号操作格式无效")?;
        profile()?.command(command)
    })();
    respond(&env, result)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_ProfileHost_inspect(
    mut env: JNIEnv<'_>,
    _class: JClass<'_>,
    format: JString<'_>,
    input: JByteArray<'_>,
) -> jstring {
    let result = (|| {
        let kind = kind(&mut env, &format)?;
        let len = env
            .get_array_length(&input)
            .map_err(|_| "无法读取备份文件")?;
        if len as usize > BACKUP_LIMIT {
            return Err("备份文件超过 2 MiB".into());
        }
        let bytes = Zeroizing::new(
            env.convert_byte_array(&input)
                .map_err(|_| "无法读取备份文件")?,
        );
        profile()?.inspect(kind, &bytes)
    })();
    respond(&env, result)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_ProfileHost_export(
    mut env: JNIEnv<'_>,
    _class: JClass<'_>,
    format: JString<'_>,
) -> jbyteArray {
    kind(&mut env, &format)
        .and_then(|kind| profile()?.export(kind))
        .ok()
        .and_then(|bytes| env.byte_array_from_slice(&bytes).ok())
        .map_or(ptr::null_mut(), JByteArray::into_raw)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_ProfileHost_indexDownloads(
    mut env: JNIEnv<'_>,
    _class: JClass<'_>,
    tree: JObject<'_>,
) -> jstring {
    let result = (|| {
        let document = env.call_method(&tree, "scan", "()Ljava/lang/String;", &[]);
        let document = document
            .map_err(|_| {
                let _ = env.exception_clear();
                "无法读取下载目录"
            })?
            .l()
            .map_err(|_| "无法读取下载目录")?;
        let text: String = env
            .get_string(&JString::from(document))
            .map_err(|_| "无法读取下载目录")?
            .into();
        let data: Value = serde_json::from_str(&text).map_err(|_| "下载索引格式无效")?;
        let items = data["items"].as_array().ok_or("下载索引格式无效")?;
        let entries: Vec<_> = items
            .iter()
            .filter_map(|item| {
                downloads::entry(&item["record"], |_, required| {
                    let locate = |name: &str| {
                        let path = item["files"][name].as_str()?;
                        path.strip_prefix("content://")
                            .filter(|rest| !rest.is_empty())
                            .map(|_| path.to_owned())
                    };
                    let video = locate(required.get(1)?)?;
                    let audio = match required.get(2) {
                        Some(name) => Some(locate(name)?),
                        None => None,
                    };
                    Some(downloads::Tracks { video, audio })
                })
            })
            .collect();
        DOWNLOADS.replace(downloads::Index {
            skipped: items.len() - entries.len(),
            entries,
            truncated: data["truncated"].as_bool().unwrap_or_default(),
        })
    })();
    respond(&env, result)
}
