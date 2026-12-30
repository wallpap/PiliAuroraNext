use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use url::Url;

use super::{Entry, Tracks};
use crate::vod::{MediaPlan, USER_AGENT};

type Result<T> = std::result::Result<T, String>;
const MAX_JOBS: usize = 256;
const MAX_TRACK_BYTES: u64 = 16 * 1024 * 1024 * 1024;
const VIDEO: &str = "video.m4s";
const AUDIO: &str = "audio.m4s";
const PLAYBACK: &str = "playback-v1.json";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub source: String,
    pub cid: String,
    pub quality: u64,
    pub title: String,
    pub part: String,
}

impl Job {
    pub fn id(&self) -> String {
        format!("nsh-{}-{}-{}", self.source, self.cid, self.quality)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    id: String,
    job: Job,
    #[serde(flatten)]
    progress: Progress,
    running: bool,
    stopping: bool,
    error: Option<String>,
}

#[derive(Clone, Copy, Default, Serialize)]
pub struct Progress {
    bytes: u64,
    total: u64,
    completed: bool,
}

impl Progress {
    fn track(folder: &Path, track: &str) -> Self {
        let total =
            Resume::read(&folder.join(format!("{track}.resume"))).map_or(0, |known| known.total);
        let completed = total > 0 && file_length(&folder.join(track)) == total;
        let bytes = if completed {
            total
        } else {
            file_length(&folder.join(format!("{track}.partial"))).min(total)
        };
        Self {
            bytes,
            total,
            completed,
        }
    }

    fn combined(self, other: Self) -> Self {
        Self {
            bytes: self.bytes + other.bytes,
            total: if self.total > 0 && other.total > 0 {
                self.total + other.total
            } else {
                0
            },
            completed: self.completed && other.completed,
        }
    }

    fn read(folder: &Path) -> Self {
        Self::track(folder, VIDEO).combined(Self::track(folder, AUDIO))
    }
}

struct Active {
    id: String,
    stop: AtomicBool,
    progress: Mutex<Progress>,
}

impl Active {
    fn new(id: String, progress: Progress) -> Self {
        Self {
            id,
            stop: AtomicBool::new(false),
            progress: Mutex::new(progress),
        }
    }

    fn progress(&self) -> Progress {
        *self.progress.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn publish(&self, progress: Progress) {
        *self.progress.lock().unwrap_or_else(|e| e.into_inner()) = progress;
    }
}

#[derive(Default)]
struct State {
    active: Option<Arc<Active>>,
    errors: HashMap<String, String>,
    playback: Option<Playback>,
}

struct Playback {
    id: String,
    ticket: u32,
    directory_revision: Option<u32>,
}

pub struct Managed {
    root: PathBuf,
    _lock: File,
    state: Mutex<State>,
    agent: ureq::Agent,
}

impl Managed {
    pub fn open(root: PathBuf) -> Result<Self> {
        fs::create_dir_all(&root).map_err(|_| "无法创建下载目录")?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join("downloads.lock"))
            .map_err(|_| "无法打开下载目录锁")?;
        lock.try_lock()
            .map_err(|_| "下载目录已由其他预览窗口打开")?;
        let agent = ureq::Agent::config_builder()
            .timeout_per_read(Some(Duration::from_secs(8)))
            .timeout_connect(Some(Duration::from_secs(8)))
            .timeout_recv_response(Some(Duration::from_secs(8)))
            .max_redirects(0)
            .build()
            .into();
        Ok(Self {
            root,
            _lock: lock,
            agent,
            state: Mutex::default(),
        })
    }

    pub fn create(&self, job: &Job) -> Result<String> {
        let _state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        let id = job.id();
        let folder = self.folder(&id)?;
        if self.job(&id).is_ok() {
            return Ok(id);
        }
        if self.jobs()?.len() >= MAX_JOBS {
            return Err("下载条目已达上限，请删除不再使用的下载".into());
        }
        fs::create_dir_all(&folder).map_err(|_| "无法创建下载条目目录")?;
        write_metadata(&folder.join("job.json"), job)?;
        Ok(id)
    }

    fn folder(&self, id: &str) -> Result<PathBuf> {
        if !id.starts_with("nsh-")
            || id.len() > 64
            || !id
                .bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-')
        {
            return Err("下载标识无效".into());
        }
        Ok(self.root.join(id))
    }

    pub fn job(&self, id: &str) -> Result<Job> {
        let folder = self.folder(id)?;
        let job: Job = read_metadata(&folder.join("job.json")).ok_or("下载条目不存在")?;
        if job.id() != id {
            return Err("下载条目已损坏".into());
        }
        Ok(job)
    }

    fn jobs(&self) -> Result<Vec<(String, Job)>> {
        let children = fs::read_dir(&self.root).map_err(|_| "无法读取下载目录")?;
        let mut jobs: Vec<_> = children
            .filter_map(|child| {
                let child = child.ok()?;
                if !child.file_type().ok()?.is_dir() {
                    return None;
                }
                let id = child.file_name().into_string().ok()?;
                Some((id.clone(), self.job(&id).ok()?))
            })
            .take(MAX_JOBS)
            .collect();
        jobs.sort_unstable_by(|(a, _), (b, _)| a.cmp(b));
        Ok(jobs)
    }

    pub fn snapshot(&self) -> Result<Vec<Row>> {
        let state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        self.jobs()?
            .into_iter()
            .map(|(id, job)| {
                let folder = self.folder(&id)?;
                let running = state.active.as_ref().filter(|active| active.id == id);
                Ok(Row {
                    progress: running
                        .map_or_else(|| Progress::read(&folder), |active| active.progress()),
                    running: running.is_some(),
                    stopping: running.is_some_and(|active| active.stop.load(Ordering::Relaxed)),
                    error: state.errors.get(&id).cloned(),
                    id,
                    job,
                })
            })
            .collect()
    }

    // A missing active job tells the page to reconcile its list, including
    // the final file commit, a pause, or an error reported by the worker.
    pub fn progress(&self, id: &str) -> Result<Option<Progress>> {
        let state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        Ok(state
            .active
            .as_ref()
            .filter(|active| active.id == id)
            .map(|active| active.progress()))
    }

    pub fn start(self: &Arc<Self>, id: &str, plan: MediaPlan) -> Result<()> {
        let mut state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        self.job(id)?;
        let folder = self.folder(id)?;
        let progress = Progress::read(&folder);
        if progress.completed {
            return Ok(());
        }
        if let Some(active) = &state.active {
            return if active.id == id && !active.stop.load(Ordering::Relaxed) {
                Ok(())
            } else {
                Err("请等待当前下载结束或暂停后再继续".into())
            };
        }
        let audio = plan.audio.as_ref().ok_or("下载源缺少音频轨")?.clone();
        let active = Arc::new(Active::new(id.to_owned(), progress));
        let worker = self.clone();
        state.errors.remove(id);
        state.active = Some(active.clone());
        if thread::Builder::new()
            .name("nsh-download".into())
            .spawn(move || {
                let result = worker
                    .transfer(&folder, VIDEO, &plan.video, &active)
                    .and_then(|_| worker.transfer(&folder, AUDIO, &audio, &active));
                if let Ok(mut state) = worker.state.lock() {
                    if let Err(error) = result
                        && !active.stop.load(Ordering::Relaxed)
                    {
                        state.errors.insert(active.id.clone(), error);
                    }
                    state.active = None;
                }
            })
            .is_err()
        {
            state.active = None;
            return Err("无法启动下载任务".into());
        }
        Ok(())
    }

    pub fn pause(&self, id: &str) -> Result<()> {
        let state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        self.job(id)?;
        if let Some(active) = &state.active
            && active.id == id
        {
            active.stop.store(true, Ordering::Relaxed);
        }
        Ok(())
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        let mut state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        self.job(id)?;
        if state.active.as_ref().is_some_and(|active| active.id == id) {
            return Err("请暂停下载并等待文件写入结束".into());
        }
        let folder = self.folder(id)?;
        for track in [VIDEO, AUDIO] {
            for name in [
                track.to_owned(),
                format!("{track}.partial"),
                format!("{track}.replacement"),
                format!("{track}.resume"),
                format!("{track}.tmp"),
            ] {
                remove_file(&folder.join(name)).map_err(|_| "无法删除媒体文件")?;
            }
        }
        remove_file(&folder.join(PLAYBACK)).map_err(|_| "无法删除播放进度")?;
        let _ = remove_file(&folder.join(PLAYBACK).with_extension("tmp"));
        remove_file(&folder.join("job.json")).map_err(|_| "无法删除下载条目")?;
        let _ = remove_file(&folder.join("job.tmp"));
        let _ = fs::remove_dir(folder);
        state.errors.remove(id);
        if state.playback.as_ref().is_some_and(|owner| owner.id == id) {
            state.playback = None;
        }
        Ok(())
    }

    fn completed_job(&self, id: &str) -> Result<(Job, PathBuf)> {
        let job = self.job(id)?;
        let folder = self.folder(id)?;
        if !Progress::read(&folder).completed {
            return Err("下载完成后可离线播放".into());
        }
        Ok((job, folder))
    }

    fn playback_path(&self, id: &str) -> Result<PathBuf> {
        if id.starts_with("nsh-") {
            return Ok(self.folder(id)?.join(PLAYBACK));
        }
        // The legacy library stays read-only. Its IDs are av<aid>:<cid> or ep<id>.
        if id.len() > 64 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b':') {
            return Err("旧版下载标识无效".into());
        }
        Ok(self
            .root
            .join("legacy-playback")
            .join(format!("{}-{PLAYBACK}", id.replace(':', "-"))))
    }

    pub(crate) fn resume_ms(&self, entry: &Entry) -> Option<u64> {
        let path = self.playback_path(&entry.id).ok()?;
        let position = u64::from(read_metadata::<u32>(&path)?);
        (position > 0 && (entry.duration_ms == 0 || position < entry.duration_ms))
            .then_some(position)
    }

    // Ownership changes only when the native player consumes an offline ticket.
    pub(crate) fn begin_playback(
        &self,
        id: &str,
        ticket: u32,
        directory_revision: Option<u32>,
    ) -> Result<()> {
        let mut state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        if directory_revision.is_none() {
            self.completed_job(id)?;
        }
        state.playback = Some(Playback {
            id: id.to_owned(),
            ticket,
            directory_revision,
        });
        Ok(())
    }

    pub(crate) fn save_playback(
        &self,
        ticket: u32,
        position_ms: i64,
        current_revision: Option<u32>,
    ) -> Result<()> {
        let state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        let owner = state
            .playback
            .as_ref()
            .filter(|owner| owner.ticket == ticket)
            .ok_or("离线播放已切换")?;
        if owner.directory_revision.is_some() && owner.directory_revision != current_revision {
            return Err("旧版下载目录已切换".into());
        }
        // -1 records confirmed completion even if the final frame precedes the duration.
        if !(-1..=i64::from(u32::MAX)).contains(&position_ms) {
            return Err("播放进度无效".into());
        }
        if owner.directory_revision.is_some() {
            fs::create_dir_all(self.root.join("legacy-playback"))
                .map_err(|_| "无法创建播放进度目录")?;
        }
        write_metadata(&self.playback_path(&owner.id)?, &position_ms)
    }

    pub fn entry(&self, id: &str) -> Result<Entry> {
        let _state = self.state.lock().map_err(|_| "下载目录暂不可用")?;
        let (job, folder) = self.completed_job(id)?;
        let uri = |name| {
            Url::from_file_path(folder.join(name))
                .map(|url| url.to_string())
                .map_err(|_| "无法定位下载文件".to_owned())
        };
        Ok(Entry {
            id: id.to_owned(),
            title: job.title,
            part: Some(job.part),
            completed: true,
            duration_ms: 0,
            updated_at: 0,
            tracks: Some(Tracks {
                video: uri(VIDEO)?,
                audio: Some(uri(AUDIO)?),
            }),
        })
    }

    fn transfer(&self, folder: &Path, track: &str, url: &str, active: &Active) -> Result<()> {
        let final_path = folder.join(track);
        if active.stop.load(Ordering::Relaxed) || Progress::track(folder, track).completed {
            return Ok(());
        }
        // A process exit may leave an uncommitted full response on disk.
        let replacement = folder.join(format!("{track}.replacement"));
        remove_file(&replacement).map_err(|_| "无法清理上次下载的临时文件")?;
        let partial = folder.join(format!("{track}.partial"));
        let metadata = folder.join(format!("{track}.resume"));
        let prior = Resume::read(&metadata);
        let offset = file_length(&partial);
        if prior
            .as_ref()
            .is_some_and(|known| offset > 0 && known.total == offset)
        {
            return fs::rename(&partial, &final_path).map_err(|_| "无法提交下载文件".into());
        }
        let prior = prior
            .as_ref()
            .filter(|known| offset > 0 && offset < known.total && known.validator.is_some());
        let mut req = self
            .agent
            .get(url)
            .header("user-agent", USER_AGENT)
            .header("referer", crate::vod::REFERER)
            .header("accept-encoding", "identity");
        if let Some(validator) = prior.and_then(|known| known.validator.as_deref()) {
            req = req
                .header("range", format!("bytes={offset}-"))
                .header("if-range", validator);
        }
        let response = req.call().map_err(|_| "连接下载源失败，可继续下载重试")?;
        let status = response.status().as_u16();
        let headers = response.headers();
        let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
        let length = header("content-length").and_then(|value| value.parse::<u64>().ok());
        let validator = header("etag")
            .filter(|value| value.starts_with('"') && value.ends_with('"'))
            .or_else(|| header("last-modified"))
            .map(str::to_owned);
        let (start, total) = match status {
            200 => (0, length.ok_or("下载源缺少文件长度")?),
            206 => {
                let known = prior.ok_or("下载源返回了未请求的分段")?;
                let expected = length.filter(|count| *count == known.total - offset);
                let range = header("content-range").and_then(parse_range);
                if expected.is_none()
                    || range != Some((offset, known.total - 1, known.total))
                    || validator != known.validator
                {
                    return Err("下载源的续传范围或文件版本不符，可删除此条目后重试".into());
                }
                (offset, known.total)
            }
            _ => return Err("下载源响应无效".into()),
        };
        if !(1..=MAX_TRACK_BYTES).contains(&total) {
            return Err("媒体文件大小超出下载范围".into());
        }
        if active.stop.load(Ordering::Relaxed) {
            return Ok(());
        }
        // A full response to If-Range may be a different object. Keep the old
        // partial and its validator paired until the replacement is durable.
        let replacing = start == 0 && prior.is_some();
        let target = if replacing { &replacement } else { &partial };
        let mut file = if start == 0 {
            File::create(target)
        } else {
            OpenOptions::new().append(true).open(target)
        }
        .map_err(|_| "无法打开下载文件")?;
        let version = Resume { total, validator };
        if start == 0 && !replacing {
            // An invalid final file must never match the new metadata by size.
            remove_file(&final_path).map_err(|_| "无法清理损坏的下载文件")?;
            write_metadata(&metadata, &version)?;
        }
        let other = Progress::track(folder, if track == VIDEO { AUDIO } else { VIDEO });
        let progress = other.combined(Progress {
            bytes: start,
            total,
            completed: false,
        });
        let result = receive(
            &mut file,
            response.into_body().into_reader(),
            total - start,
            active,
            progress,
        );
        drop(file);
        if replacing && !matches!(result, Ok(true)) {
            let _ = remove_file(target);
        }
        if !result? {
            return Ok(());
        }
        fs::rename(target, &final_path).map_err(|_| "无法提交下载文件")?;
        if replacing {
            write_metadata(&metadata, &version)?;
            remove_file(&partial).map_err(|_| "无法清理旧的下载断点")?;
        }
        Ok(())
    }
}

fn receive(
    file: &mut File,
    mut reader: impl Read,
    mut remaining: u64,
    active: &Active,
    mut progress: Progress,
) -> Result<bool> {
    active.publish(progress);
    let mut buffer = vec![0; 128 * 1024];
    while remaining > 0 && !active.stop.load(Ordering::Relaxed) {
        let limit = remaining.min(buffer.len() as u64) as usize;
        let count = reader
            .read(&mut buffer[..limit])
            .map_err(|_| "下载连接中断，可从断点继续")?;
        if count == 0 {
            return Err("下载响应提前结束，可从断点继续".into());
        }
        file.write_all(&buffer[..count])
            .map_err(|_| "写入下载文件失败")?;
        remaining -= count as u64;
        progress.bytes += count as u64;
        active.publish(progress);
    }
    file.sync_all().map_err(|_| "无法保存下载文件")?;
    Ok(remaining == 0)
}

#[derive(Serialize, Deserialize)]
struct Resume {
    total: u64,
    validator: Option<String>,
}

impl Resume {
    fn read(path: &Path) -> Option<Self> {
        read_metadata::<Self>(path).filter(|known| (1..=MAX_TRACK_BYTES).contains(&known.total))
    }
}

fn read_metadata<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(16 * 1024)
        .read_to_end(&mut bytes)
        .ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn write_metadata(path: &Path, value: &impl Serialize) -> Result<()> {
    let temp = path.with_extension("tmp");
    let mut file = File::create(&temp).map_err(|_| "无法保存下载记录")?;
    serde_json::to_writer(&mut file, value).map_err(|_| "无法写入下载记录")?;
    file.sync_all().map_err(|_| "无法提交下载记录")?;
    drop(file);
    fs::rename(&temp, path).map_err(|_| "无法提交下载记录".into())
}

fn remove_file(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn file_length(path: &Path) -> u64 {
    fs::metadata(path)
        .ok()
        .filter(|data| data.is_file())
        .map_or(0, |data| data.len())
}

fn parse_range(value: &str) -> Option<(u64, u64, u64)> {
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    Some((start.parse().ok()?, end.parse().ok()?, total.parse().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        downloads,
        vod::{Catalog, Query},
    };
    use serde_json::json;
    use std::{
        io::{BufRead, BufReader},
        net::TcpListener,
        sync::atomic::AtomicUsize,
        time::{SystemTime, UNIX_EPOCH},
    };

    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            // Parallel tests can observe the same system clock tick on Windows.
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let name = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = std::env::temp_dir().canonicalize().unwrap();
            let path = root.join(format!(
                "nsh-download-test-{}-{name}-{id}",
                std::process::id()
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn server(response: &'static str, range: &str) -> (String, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}/track", listener.local_addr().unwrap());
        let range = range.to_owned();
        let worker = thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            let mut stream = loop {
                match listener.accept() {
                    Ok((stream, _)) => break stream,
                    Err(error)
                        if error.kind() == io::ErrorKind::WouldBlock
                            && std::time::Instant::now() < deadline =>
                    {
                        thread::sleep(Duration::from_millis(5));
                    }
                    Err(error) => panic!("{error}"),
                }
            };
            // Windows inherits nonblocking mode from the listening socket.
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut request = BufReader::new(&mut stream);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                if request.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                headers += &line.to_ascii_lowercase();
            }
            assert!(headers.contains(&format!("range: bytes={range}-\r\n")));
            assert!(headers.contains("if-range: \"v1\"\r\n"));
            stream.write_all(response.as_bytes()).unwrap();
        });
        (url, worker)
    }

    #[test]
    fn offline_progress_follows_consumed_tickets_across_restart_and_deletion() {
        let root = Scratch::new();
        let open = || Catalog::with_profile(None, Arc::default(), Some(root.0.clone()));
        let catalog = open();
        let job = Job {
            source: "BV1xx411c7mD".into(),
            cid: "1".into(),
            quality: 64,
            title: "测试".into(),
            part: "第一集".into(),
        };
        let id = job.id();
        let folder = root.0.join(&id);
        catalog.query(Query::CreateDownload { job }).unwrap();
        for track in [VIDEO, AUDIO] {
            fs::write(folder.join(track), b"test").unwrap();
            write_metadata(
                &folder.join(format!("{track}.resume")),
                &Resume {
                    total: 4,
                    validator: None,
                },
            )
            .unwrap();
        }
        let media = || Query::OfflineMedia { id: id.clone() };
        let save = |ticket: u32, position: i64| {
            serde_json::from_value::<Query>(json!({
                "action": "saveOfflineProgress", "ticket": ticket, "positionMs": position
            }))
            .unwrap()
        };
        let first = catalog.query(media()).unwrap();
        let ticket = first["ticket"].as_u64().unwrap() as u32;
        assert!(first["resumeMs"].is_null());
        assert!(catalog.query(save(ticket, 5000)).is_err());
        catalog.take_plan(ticket).unwrap();
        catalog.query(save(ticket, 35555)).unwrap();
        let second = catalog.query(media()).unwrap();
        assert_eq!(second["resumeMs"], 35555);
        let next = second["ticket"].as_u64().unwrap() as u32;
        catalog.take_plan(next).unwrap();
        assert!(catalog.query(save(ticket, -1)).is_err());
        assert!(catalog.query(save(next, -2)).is_err());
        drop(catalog);

        let catalog = open();
        let restored = catalog.query(media()).unwrap();
        assert_eq!(restored["resumeMs"], 35555);
        let ticket = restored["ticket"].as_u64().unwrap() as u32;
        catalog.take_plan(ticket).unwrap();
        catalog.query(save(ticket, -1)).unwrap();
        assert!(catalog.query(media()).unwrap()["resumeMs"].is_null());
        catalog.query(save(ticket, 1080)).unwrap();
        assert_eq!(catalog.query(media()).unwrap()["resumeMs"], 1080);
        fs::write(folder.join(PLAYBACK), b"invalid").unwrap();
        assert!(catalog.query(media()).unwrap()["resumeMs"].is_null());
        catalog.query(Query::RemoveDownload { id }).unwrap();
        assert!(catalog.query(save(ticket, 2000)).is_err());
        assert!(!folder.exists());
    }

    #[test]
    fn legacy_progress_uses_local_storage_and_checks_duration_and_directory_revision() {
        let root = Scratch::new();
        let library = Arc::new(downloads::Library::default());
        let catalog = Catalog::with_profile(None, library.clone(), Some(root.0.clone()));
        let entry = downloads::entry(
            &json!({"title":"测试", "avid":1, "page_data":{"cid":2},
            "is_completed":true, "media_type":1, "type_tag":"64", "total_time_milli":9000}),
            |_, _| {
                Some(Tracks {
                    video: "content://download/video".into(),
                    audio: None,
                })
            },
        )
        .unwrap();
        let replace = || {
            library
                .replace(downloads::Index {
                    entries: vec![entry.clone()],
                    skipped: 0,
                    truncated: false,
                })
                .unwrap()
        };
        replace();
        let media = || {
            catalog
                .query(Query::OfflineMedia {
                    id: entry.id.clone(),
                })
                .unwrap()
        };
        let ticket = media()["ticket"].as_u64().unwrap() as u32;
        catalog.take_plan(ticket).unwrap();
        let save = |position_ms| {
            catalog.query(Query::SaveOfflineProgress {
                ticket,
                position_ms,
            })
        };
        save(9000).unwrap();
        assert!(media()["resumeMs"].is_null());
        save(8000).unwrap();
        replace();
        assert!(save(0).is_err());
        assert_eq!(media()["resumeMs"], 8000);
        assert!(root.0.join("legacy-playback").is_dir());
    }

    #[test]
    fn progress_follows_the_active_worker_until_commit_or_pause() {
        let root = Scratch::new();
        let storage = Managed::open(root.0.clone()).unwrap();
        let active = Arc::new(Active::new("nsh-current".into(), Progress::default()));
        storage.state.lock().unwrap().active = Some(active.clone());
        let mut file = File::create(root.0.join("transfer")).unwrap();
        let initial = Progress {
            bytes: 2,
            total: 5,
            completed: false,
        };
        assert!(receive(&mut file, &b"abc"[..], 3, &active, initial).unwrap());
        let progress = storage.progress("nsh-current").unwrap().unwrap();
        assert_eq!(progress.bytes, 5);
        assert_eq!(progress.total, 5);
        assert!(!progress.completed);
        assert!(storage.progress("nsh-other").unwrap().is_none());
        storage.state.lock().unwrap().active = None;
        assert!(storage.progress("nsh-current").unwrap().is_none());
    }

    #[test]
    fn resumes_persisted_track_and_exposes_only_complete_dual_tracks() {
        let root = Scratch::new();
        let storage = Managed::open(root.0.clone()).unwrap();
        let id = storage
            .create(&Job {
                source: "BV1xx411c7mD".into(),
                cid: "1".into(),
                quality: 64,
                title: "下载样片".into(),
                part: "P1".into(),
            })
            .unwrap();
        let folder = storage.folder(&id).unwrap();
        fs::write(folder.join("video.m4s.partial"), "abc").unwrap();
        write_metadata(
            &folder.join("video.m4s.resume"),
            &Resume {
                total: 6,
                validator: Some("\"v1\"".into()),
            },
        )
        .unwrap();
        drop(storage);
        let storage = Managed::open(root.0.clone()).unwrap();
        assert_eq!(storage.snapshot().unwrap()[0].progress.bytes, 3);
        assert!(storage.entry(&id).is_err());
        let active = Active::new(id.clone(), Progress::read(&folder));
        let (url, worker) = server(
            "HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 2-4/6\r\nETag: \"v1\"\r\nConnection: close\r\n\r\nbad",
            "3",
        );
        assert!(storage.transfer(&folder, VIDEO, &url, &active).is_err());
        worker.join().unwrap();
        assert_eq!(fs::read(folder.join("video.m4s.partial")).unwrap(), b"abc");

        fs::write(folder.join("video.m4s.replacement"), "interrupted").unwrap();
        let (url, worker) = server(
            "HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nETag: \"v1\"\r\nConnection: close\r\n\r\ndef",
            "3",
        );
        storage.transfer(&folder, VIDEO, &url, &active).unwrap();
        worker.join().unwrap();
        assert_eq!(fs::read(folder.join(VIDEO)).unwrap(), b"abcdef");
        assert!(!folder.join("video.m4s.replacement").exists());
        assert!(storage.entry(&id).is_err());

        fs::write(folder.join("audio.m4s.partial"), "old").unwrap();
        write_metadata(
            &folder.join("audio.m4s.resume"),
            &Resume {
                total: 6,
                validator: Some("\"v1\"".into()),
            },
        )
        .unwrap();
        // The server ignored If-Range, then disconnected during the new version.
        let (url, worker) = server(
            "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nETag: \"v2\"\r\nConnection: close\r\n\r\nfr",
            "3",
        );
        assert!(storage.transfer(&folder, AUDIO, &url, &active).is_err());
        worker.join().unwrap();
        drop(storage);
        let storage = Managed::open(root.0.clone()).unwrap();
        assert_eq!(fs::read(folder.join("audio.m4s.partial")).unwrap(), b"old");
        assert!(!folder.join("audio.m4s.replacement").exists());
        assert!(storage.entry(&id).is_err());
        assert_eq!(storage.snapshot().unwrap()[0].progress.bytes, 9);

        let (url, worker) = server(
            "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nETag: \"v2\"\r\nConnection: close\r\n\r\nfresh",
            "3",
        );
        storage.transfer(&folder, AUDIO, &url, &active).unwrap();
        assert_eq!(active.progress().bytes, 11);
        assert_eq!(active.progress().total, 11);
        worker.join().unwrap();
        let rows = serde_json::to_value(storage.snapshot().unwrap()).unwrap();
        assert_eq!(rows[0]["bytes"], 11);
        assert_eq!(rows[0]["total"], 11);
        assert_eq!(rows[0]["completed"], true);
        assert_eq!(fs::read(folder.join(AUDIO)).unwrap(), b"fresh");
        assert!(!folder.join("audio.m4s.partial").exists());
        let tracks = storage.entry(&id).unwrap().tracks.unwrap();
        assert!(tracks.video.starts_with("file:"));
        assert!(tracks.audio.unwrap().ends_with("/audio.m4s"));
        storage.remove(&id).unwrap();
        assert!(storage.snapshot().unwrap().is_empty());
    }
}
