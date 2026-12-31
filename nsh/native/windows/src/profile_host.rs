use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Write},
    os::windows::{ffi::OsStringExt as _, fs::MetadataExt as _},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{TrySendError, sync_channel},
    },
    thread,
};

use preview_contract::downloads::{self, DIRECTORY_LIMIT, RECORD_LIMIT};
use preview_contract::profile::diagnostics::Counters;
use preview_contract::profile::{
    BACKUP_LIMIT, Command, Document, Kind, Profile, Result, Storage, read_backup,
};
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{ERROR_CANCELLED, HLOCAL, HWND, LocalFree},
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
            CoTaskMemFree, CoUninitialize,
        },
        UI::{
            Shell::{
                Common::COMDLG_FILTERSPEC, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM,
                FOS_OVERWRITEPROMPT, FOS_PICKFOLDERS, FileOpenDialog, FileSaveDialog, IFileDialog,
                IFileOpenDialog, IFileSaveDialog, SIGDN_FILESYSPATH,
            },
            WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
        },
    },
    core::{HRESULT, w},
};
use zeroize::{Zeroize, Zeroizing};

pub struct ProfileFile {
    folder: PathBuf,
    _session_lock: File,
}

impl ProfileFile {
    fn open() -> Result<Self> {
        let folder = data_directory().ok_or("无法定位预览版数据目录")?;
        fs::create_dir_all(&folder).map_err(|_| "无法创建预览版数据目录")?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(folder.join("profile.lock"))
            .map_err(|_| "无法打开本机数据锁")?;
        lock.try_lock()
            .map_err(|_| "本机账号数据已由另一个预览窗口打开")?;
        Ok(Self {
            folder,
            _session_lock: lock,
        })
    }
}

pub(super) fn data_directory() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("PiliAuroraNext.NSHPreview"))
}

impl ProfileFile {
    fn path(&self, document: Document) -> PathBuf {
        self.folder.join(match document {
            Document::Profile => "profile.dat",
            Document::SearchHistory => "search.dat",
            Document::SubscriptionMedia => "subscriptions.dat",
            Document::SavedReplies => "replies.dat",
            Document::Diagnostics => "diagnostics.dat",
        })
    }

    fn counters(&self) -> Option<Counters> {
        use windows::Win32::{
            Foundation::FILETIME,
            System::{
                ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
                Threading::{GetCurrentProcess, GetProcessTimes},
            },
        };
        let ticks =
            |time: FILETIME| ((time.dwHighDateTime as u64) << 32) | time.dwLowDateTime as u64;
        let mut memory = PROCESS_MEMORY_COUNTERS::default();
        let [mut created, mut exited, mut kernel, mut user] = [FILETIME::default(); 4];
        // SAFETY: Current-process pseudo handle, with live, correctly sized outputs.
        unsafe {
            let process = GetCurrentProcess();
            GetProcessTimes(process, &mut created, &mut exited, &mut kernel, &mut user).ok()?;
            GetProcessMemoryInfo(
                process,
                &mut memory,
                size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            )
            .ok()?;
        }
        Some(Counters {
            cpu_ms: (ticks(kernel) + ticks(user)) / 10_000,
            resident_bytes: memory.WorkingSetSize as u64,
        })
    }
}

impl Storage for ProfileFile {
    fn read(&self, document: Document) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let file = match File::open(self.path(document)) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("无法打开本机数据".into()),
        };
        let mut data = Vec::new();
        use std::io::Read as _;
        file.take(BACKUP_LIMIT as u64 + 16_385)
            .read_to_end(&mut data)
            .map_err(|_| "无法读取本机数据")?;
        if data.len() > BACKUP_LIMIT + 16_384 {
            return Err("本机数据大小无效".into());
        }
        dpapi(&data, false).map(Some)
    }

    fn replace(&self, document: Document, plaintext: &[u8]) -> Result<()> {
        let encrypted = dpapi(plaintext, true)?;
        let path = self.path(document);
        let temporary = path.with_extension("new");
        let saved = (|| -> io::Result<()> {
            let mut file = File::create(&temporary)?;
            file.write_all(&encrypted)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temporary, path)
        })();
        if saved.is_err() {
            let _ = fs::remove_file(&temporary);
            return Err("无法保存本机数据，请检查磁盘后重试".into());
        }
        Ok(())
    }
}

#[test]
fn process_metrics_and_diagnostic_storage_work_in_an_isolated_folder() {
    let folder = std::env::temp_dir().join(format!("nsh-diagnostics-{}", std::process::id()));
    fs::create_dir(&folder).unwrap();
    let lock = folder.join("profile.lock");
    let file = ProfileFile {
        folder: folder.clone(),
        _session_lock: File::create_new(&lock).unwrap(),
    };
    let sample = file.counters().unwrap();
    assert!(sample.resident_bytes > 0);
    let payload =
        json!({ "residentBytes": sample.resident_bytes, "cpuMs": sample.cpu_ms }).to_string();
    let path = file.path(Document::Diagnostics);
    file.replace(Document::Diagnostics, payload.as_bytes())
        .unwrap();
    assert_ne!(fs::read(&path).unwrap(), payload.as_bytes());
    assert_eq!(
        file.read(Document::Diagnostics)
            .unwrap()
            .unwrap()
            .as_slice(),
        payload.as_bytes()
    );
    assert!(!file.path(Document::Profile).exists());
    drop(file);
    fs::remove_file(path).unwrap();
    fs::remove_file(lock).unwrap();
    fs::remove_dir(folder).unwrap();
}

fn dpapi(bytes: &[u8], protect: bool) -> Result<Zeroizing<Vec<u8>>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: the input lives through the call and DPAPI allocates the output
    // with LocalAlloc. Only the requested current-user scope is used.
    unsafe {
        if protect {
            CryptProtectData(
                &input,
                w!("PiliAurora NSH Preview"),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
        .map_err(|_| "Windows 无法读取或保护本机数据")?;
        let data = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = Zeroizing::new(data.to_vec());
        if !protect {
            data.zeroize();
        }
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(result)
    }
}

pub fn install(
    options: &nsh_platform_windows::AppOptions,
    downloads: Arc<downloads::Library>,
) -> std::result::Result<Arc<Profile>, String> {
    let profile = ProfileFile::open()
        .map(|file| Arc::new(Profile::with_sampler(file, ProfileFile::counters)));
    let state = profile.clone();
    let signing_in = Arc::new(AtomicBool::new(false));
    // Match Android's FIFO for local edits. DPAPI and sync_all must not block
    // the window, nor can a later clear overtake a submitted search.
    let (io, tasks) = sync_channel(16);
    options.host.handle("profile.command", move |mut call| {
        let Ok(command) = serde_json::from_value::<Command>(call.take_data()) else {
            return call.reject("账号操作格式无效");
        };
        let profile = match &state {
            Ok(profile) => profile,
            Err(error) => return call.reject(error.clone()),
        };
        if !command.calls_passport() {
            match io.try_send((profile.clone(), command, call)) {
                Ok(()) => {}
                Err(TrySendError::Full((_, _, call))) => call.reject("本机操作较多，请重试"),
                Err(TrySendError::Disconnected((_, _, call))) => call.reject("本机存储不可用"),
            }
            return;
        }
        if signing_in.swap(true, Ordering::AcqRel) {
            return call.reject("正在查询登录状态，请重试");
        }
        let profile = profile.clone();
        let busy = signing_in.clone();
        if thread::Builder::new()
            .name("profile-login".into())
            .spawn(move || {
                let result = profile.command(command);
                busy.store(false, Ordering::Release);
                call.reply(result);
            })
            .is_err()
        {
            signing_in.store(false, Ordering::Release);
        }
    });
    thread::Builder::new()
        .name("profile-io".into())
        .spawn(move || {
            for (profile, command, call) in tasks {
                call.reply(profile.command(command));
            }
        })
        .map_err(|_| "无法启动本机存储")?;
    let picking = Arc::new(AtomicBool::new(false));
    for (channel, pick) in [("legacy.downloads", true), ("legacy.restore", false)] {
        let busy = picking.clone();
        let downloads = downloads.clone();
        options.host.handle(channel, move |call| {
            if busy.swap(true, Ordering::Acquire) {
                return call.reject("请先完成当前文件操作");
            }
            let owner = current_owner();
            let worker_busy = busy.clone();
            let downloads = downloads.clone();
            if thread::Builder::new()
                .name("legacy-downloads".into())
                .spawn(move || {
                    let result = inspect_downloads(owner, pick, &downloads);
                    worker_busy.store(false, Ordering::Release);
                    call.reply(result);
                })
                .is_err()
            {
                busy.store(false, Ordering::Release);
            }
        });
    }
    for (channel, saving) in [("profile.import", false), ("profile.export", true)] {
        let state = profile.clone();
        let picking = picking.clone();
        options.host.handle(channel, move |mut call| {
            let Ok(kind) = serde_json::from_value::<Kind>(call.take_data()) else {
                return call.reject("请选择备份类型");
            };
            if !saving && kind == Kind::Diagnostics {
                return call.reject("诊断记录仅支持导出");
            }
            let profile = match &state {
                Ok(profile) => profile.clone(),
                Err(error) => return call.reject(error.clone()),
            };
            if picking.swap(true, Ordering::Acquire) {
                return call.reject("请先完成当前文件操作");
            }
            let owner = current_owner();
            let busy = picking.clone();
            let reply = Arc::new(std::sync::Mutex::new(Some(call)));
            let worker_reply = reply.clone();
            if thread::Builder::new()
                .name("profile-file".into())
                .spawn(move || {
                    let result = run_dialog(owner, kind, saving, &profile);
                    busy.store(false, Ordering::Release);
                    if let Some(call) = worker_reply.lock().ok().and_then(|mut reply| reply.take())
                    {
                        call.reply(result);
                    }
                })
                .is_err()
            {
                picking.store(false, Ordering::Release);
                if let Some(call) = reply.lock().ok().and_then(|mut reply| reply.take()) {
                    call.reject("无法打开文件选择器");
                }
            }
        });
    }
    profile
}

fn current_owner() -> isize {
    // SAFETY: the optional owner is passed back to the shell as a HWND.
    unsafe {
        let window = GetForegroundWindow();
        let mut process = 0;
        GetWindowThreadProcessId(window, Some(&mut process));
        if process == std::process::id() {
            window.0 as isize
        } else {
            0
        }
    }
}

fn run_dialog(owner: isize, kind: Kind, saving: bool, profile: &Profile) -> Result<Value> {
    let picked = with_file_dialog(|| pick_path(HWND(owner as *mut _), kind, saving))?;
    let Some(path) = picked else {
        return Ok(Value::Null);
    };
    if saving {
        let bytes = profile.export(kind)?;
        fs::write(path, bytes).map_err(|_| "无法写入备份文件")?;
        Ok(json!({ "saved": true }))
    } else {
        let file = File::open(path).map_err(|_| "无法打开备份文件")?;
        profile.inspect(kind, &read_backup(file)?)
    }
}

fn with_file_dialog(
    pick: impl FnOnce() -> windows::core::Result<Option<PathBuf>>,
) -> Result<Option<PathBuf>> {
    // SAFETY: this worker owns the COM apartment and drops all interfaces
    // before uninitializing it.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|_| "无法初始化文件选择器")?;
        let result = pick();
        CoUninitialize();
        result
    }
    .map_err(|_| "无法打开文件选择器".into())
}

fn pick_path(owner: HWND, kind: Kind, saving: bool) -> windows::core::Result<Option<PathBuf>> {
    // SAFETY: all interfaces belong to the worker's STA and path memory is
    // released with the shell allocator after copying.
    unsafe {
        let dialog: IFileDialog = if saving {
            let dialog: IFileSaveDialog =
                CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
            let name = windows::core::HSTRING::from(kind.filename());
            dialog.SetFileName(&name)?;
            dialog.into()
        } else {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.into()
        };
        dialog.SetOptions(
            dialog.GetOptions()?
                | FOS_FORCEFILESYSTEM
                | if saving {
                    FOS_OVERWRITEPROMPT
                } else {
                    FOS_FILEMUSTEXIST
                },
        )?;
        dialog.SetFileTypes(&[COMDLG_FILTERSPEC {
            pszName: w!("JSON 文件"),
            pszSpec: w!("*.json"),
        }])?;
        dialog.SetDefaultExtension(w!("json"))?;
        show_dialog(&dialog, owner)
    }
}

unsafe fn show_dialog(dialog: &IFileDialog, owner: HWND) -> windows::core::Result<Option<PathBuf>> {
    // SAFETY: caller has an initialized STA; the shell allocates the returned path.
    unsafe {
        match dialog.Show((!owner.0.is_null()).then_some(owner)) {
            Ok(()) => {}
            Err(error) if error.code() == HRESULT::from_win32(ERROR_CANCELLED.0) => {
                return Ok(None);
            }
            Err(error) => return Err(error),
        }
        let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = PathBuf::from(std::ffi::OsString::from_wide(name.as_wide()));
        CoTaskMemFree(Some(name.0.cast()));
        Ok(Some(path))
    }
}

fn inspect_downloads(owner: isize, pick: bool, library: &downloads::Library) -> Result<Value> {
    let saved = data_directory().map(|dir| dir.join("legacy-download-folder.json"));
    if !pick {
        if let Some(file) = saved
            && let Ok(file) = File::open(file)
        {
            let path: PathBuf = serde_json::from_reader(file.take(64 * 1024))
                .map_err(|_| "保存的下载目录无法读取，请重新选择")?;
            if !path.is_absolute() {
                return Err("保存的下载目录已失效，请重新选择".into());
            }
            return scan_downloads(&path, library);
        }
        return Ok(Value::Null);
    }
    let path = with_file_dialog(|| {
        // SAFETY: the file picker runs in this thread's STA.
        unsafe {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            let dialog: IFileDialog = dialog.into();
            dialog.SetOptions(dialog.GetOptions()? | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)?;
            dialog.SetTitle(w!("选择旧版 download 目录"))?;
            show_dialog(&dialog, HWND(owner as *mut _))
        }
    })?;
    let Some(path) = path else {
        return Ok(Value::Null);
    };
    let index = scan_downloads(&path, library)?;
    if let Some(saved) = saved
        && let Ok(bytes) = serde_json::to_vec(&path)
    {
        let temp = saved.with_extension("tmp");
        if fs::write(&temp, bytes).is_ok() {
            let _ = fs::rename(temp, saved);
        }
    }
    Ok(index)
}

fn scan_downloads(path: &Path, library: &downloads::Library) -> Result<Value> {
    let pages = fs::read_dir(path).map_err(|_| "无法读取下载目录")?;
    let mut entries = Vec::new();
    let mut skipped = 0;
    let mut visited = 0;
    let mut truncated = false;
    'scan: for page in pages.take(DIRECTORY_LIMIT + 1).flatten() {
        visited += 1;
        if visited > DIRECTORY_LIMIT {
            truncated = true;
            break;
        }
        if !local_download_metadata(&page.path()).is_some_and(|info| info.is_dir()) {
            continue;
        }
        let Ok(parts) = fs::read_dir(page.path()) else {
            skipped += 1;
            continue;
        };
        for part in parts.flatten() {
            visited += 1;
            if visited > DIRECTORY_LIMIT {
                truncated = true;
                break 'scan;
            }
            let directory = part.path();
            if !local_download_metadata(&directory).is_some_and(|info| info.is_dir()) {
                continue;
            }
            let record = ["entry.json", "entry.json.bak", "entry.json.tmp"]
                .iter()
                .find_map(|name| {
                    let record = read_download_record(&directory.join(name))?;
                    downloads::entry(&record, |folder, required| {
                        locate_download_tracks(&directory.join(folder), required)
                    })
                });
            if let Some(record) = record {
                entries.push(record);
            } else {
                skipped += 1;
            }
        }
    }
    library.replace(downloads::Index {
        entries,
        skipped,
        truncated,
    })
}

fn locate_download_tracks(folder: &Path, required: &[&str]) -> Option<downloads::Tracks> {
    if !local_download_metadata(folder).is_some_and(|info| info.is_dir()) {
        return None;
    }
    let index = ["index.json", "index.json.bak", "index.json.tmp"]
        .iter()
        .find_map(|name| read_download_record(&folder.join(name)).filter(Value::is_object))?;
    let video_name = *required.get(1)?;
    if video_name == "0.mp4"
        && index["segment_list"]
            .as_array()
            .is_some_and(|list| list.len() > 1)
    {
        return None;
    }
    let locate = |name: &str| {
        let path = folder.join(name);
        local_download_metadata(&path).filter(|info| info.is_file() && info.len() > 0)?;
        path.into_os_string().into_string().ok()
    };
    let audio = match required.get(2) {
        Some(name) => Some(locate(name)?),
        None => None,
    };
    Some(downloads::Tracks {
        video: locate(video_name)?,
        audio,
    })
}

fn read_download_record(path: &Path) -> Option<Value> {
    let metadata = local_download_metadata(path)?;
    if !metadata.is_file() || metadata.len() > RECORD_LIMIT as u64 {
        return None;
    }
    serde_json::from_reader(File::open(path).ok()?.take(RECORD_LIMIT as u64 + 1)).ok()
}

fn local_download_metadata(path: &Path) -> Option<Metadata> {
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    let metadata = fs::symlink_metadata(path).ok()?;
    (metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0).then_some(metadata)
}
