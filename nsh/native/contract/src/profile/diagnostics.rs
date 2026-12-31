use std::{
    collections::VecDeque,
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
        mpsc::{self, Receiver, SyncSender},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{Document, Result, Storage};

const MAX_RECORDS: usize = 200;
const MAX_SAMPLES: usize = 240;
const WRITE_INTERVAL: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    Trace,
    Debug,
    Info,
    Warning,
    Error,
    Off,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Channel {
    Runtime,
    Player,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Edit {
    Level { channel: Channel, level: Level },
    Performance { enabled: bool, interval: u32 },
    Clear,
}

// Only closed vocabularies and numbers cross the recording boundary. In particular,
// never persist a Query, a player snapshot, a URL or the text of a service error.
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Category {
    Profile,
    Settings,
    Login,
    Account,
    Backup,
    Local,
    Discovery,
    Search,
    Detail,
    Social,
    Messages,
    Comments,
    Downloads,
    Library,
    Live,
    Media,
    Episode,
    Course,
    Offline,
    LiveMedia,
    Metadata,
    Progress,
    Player,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PlayerEvent {
    Loading,
    Buffering,
    Playing,
    Paused,
    Ended,
    Failed,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Outcome {
    Success,
    Failure,
    Timeout,
    Unavailable,
    Verification,
    LoginRequired,
    Network,
    Http(u16),
    Playback(PlayerEvent),
}

impl Outcome {
    fn failure(message: &str) -> Self {
        match message {
            "请求超时，请重试" => Self::Timeout,
            "无法连接服务，请检查网络后重试" => Self::Network,
            "此内容需要登录" | "请先登录" => Self::LoginRequired,
            "服务端要求额外验证，请检查登录状态或稍后重试（-352）" => {
                Self::Verification
            }
            "此内容不可用" | "此视频不可用" => Self::Unavailable,
            _ => message
                .strip_prefix("请求失败（HTTP ")
                .and_then(|value| value.strip_suffix('）'))
                .and_then(|code| code.parse().ok())
                .filter(|code| (100..=599).contains(code))
                .map_or(Self::Failure, Self::Http),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    time: u64,
    channel: Channel,
    level: Level,
    category: Category,
    outcome: Outcome,
    elapsed_ms: Option<u32>,
}

fn timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub struct Counters {
    pub cpu_ms: u64,
    pub resident_bytes: u64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Sample {
    time: u64,
    cpu_percent: Option<f64>,
    resident_bytes: u64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Journal {
    runtime: Level,
    player: Level,
    interval: u32,
    records: VecDeque<Record>,
    samples: VecDeque<Sample>,
}

impl Default for Journal {
    fn default() -> Self {
        Self {
            runtime: Level::Warning,
            player: Level::Info,
            interval: 1000,
            records: VecDeque::new(),
            samples: VecDeque::new(),
        }
    }
}

impl Journal {
    fn load(storage: &dyn Storage) -> Result<Self> {
        let Some(bytes) = storage.read(Document::Diagnostics)? else {
            return Ok(Self::default());
        };
        serde_json::from_slice::<Self>(&bytes)
            .ok()
            .filter(|data| {
                matches!(data.interval, 250 | 1000 | 5000)
                    && data.records.len() <= MAX_RECORDS
                    && data.samples.len() <= MAX_SAMPLES
            })
            .ok_or_else(|| "本机诊断记录已损坏，可清除后重试".into())
    }

    fn save(&self, storage: &dyn Storage) -> Result<()> {
        let bytes = serde_json::to_vec(self).map_err(|_| "无法生成诊断记录")?;
        storage.replace(Document::Diagnostics, &bytes)
    }

    fn push(&mut self, record: Record) -> bool {
        let minimum = match record.channel {
            Channel::Runtime => self.runtime,
            Channel::Player => self.player,
        };
        if record.level < minimum {
            return false;
        }
        self.records.push_front(record);
        self.records.truncate(MAX_RECORDS);
        true
    }
}

enum Task {
    Record(Instant, Record),
    Snapshot(Option<Edit>, mpsc::Sender<Result<Value>>),
}

pub(crate) struct Recorder {
    tasks: SyncSender<Task>,
    dropped: Arc<AtomicU32>,
}

impl Recorder {
    pub fn new(
        storage: Arc<dyn Storage>,
        sample: impl Fn() -> Option<Counters> + Send + 'static,
    ) -> Self {
        // Keep both the keystore and disk writes off the playback and query workers.
        let (tasks, receiver) = mpsc::sync_channel(256);
        let dropped = Arc::new(AtomicU32::new(0));
        let counter = dropped.clone();
        let _ = thread::Builder::new()
            .name("diagnostics".into())
            .spawn(move || {
                Worker::new(&*storage, &sample, &counter).run(receiver);
            });
        Self { tasks, dropped }
    }

    fn submit(&self, start: Instant, record: Record) {
        if self.tasks.try_send(Task::Record(start, record)).is_err() {
            self.dropped.fetch_add(1, Ordering::Relaxed);
        }
    }

    pub fn completed(&self, category: Category, start: Instant, result: &Result<Value>) {
        use Category::*;
        let elapsed = start.elapsed();
        let (channel, normal) = match category {
            Media | Episode | Course | Offline | LiveMedia => (Channel::Player, Level::Info),
            Metadata => (Channel::Player, Level::Debug),
            Progress => (Channel::Player, Level::Trace),
            Profile | Local => (Channel::Runtime, Level::Trace),
            Settings | Account | Backup => (Channel::Runtime, Level::Info),
            _ => (Channel::Runtime, Level::Debug),
        };
        let (level, outcome) = match result {
            Err(error) => (Level::Error, Outcome::failure(error)),
            Ok(_) if elapsed >= Duration::from_secs(3) => (Level::Warning, Outcome::Success),
            Ok(_) => (normal, Outcome::Success),
        };
        self.submit(
            start,
            Record {
                time: timestamp(),
                channel,
                level,
                category,
                outcome,
                elapsed_ms: Some(elapsed.as_millis().min(u32::MAX as u128) as u32),
            },
        );
    }

    pub fn player(&self, event: PlayerEvent) {
        let level = match event {
            PlayerEvent::Failed => Level::Error,
            PlayerEvent::Loading | PlayerEvent::Buffering => Level::Debug,
            _ => Level::Info,
        };
        self.submit(
            Instant::now(),
            Record {
                time: timestamp(),
                channel: Channel::Player,
                category: Category::Player,
                level,
                outcome: Outcome::Playback(event),
                elapsed_ms: None,
            },
        );
    }

    pub fn snapshot(&self, edit: Option<Edit>) -> Result<Value> {
        let (reply, result) = mpsc::channel();
        self.tasks
            .send(Task::Snapshot(edit, reply))
            .map_err(|_| "诊断服务不可用")?;
        result.recv().map_err(|_| "读取诊断记录失败")?
    }
}

struct Worker<'a> {
    storage: &'a dyn Storage,
    sample: &'a dyn Fn() -> Option<Counters>,
    dropped: &'a AtomicU32,
    journal: Result<Journal>,
    cleared: Option<Instant>,
    flush: Option<Instant>,
    tracing: Option<(Instant, u64)>,
    sample_failed: bool,
}

impl<'a> Worker<'a> {
    fn new(
        storage: &'a dyn Storage,
        sample: &'a dyn Fn() -> Option<Counters>,
        dropped: &'a AtomicU32,
    ) -> Self {
        Self {
            storage,
            sample,
            dropped,
            journal: Journal::load(storage),
            cleared: None,
            flush: None,
            tracing: None,
            sample_failed: false,
        }
    }

    fn run(&mut self, receiver: Receiver<Task>) {
        loop {
            let now = Instant::now();
            if self.flush.is_some_and(|due| now >= due) {
                self.flush(now);
            }
            let next = self.next_sample(now).into_iter().chain(self.flush).min();
            let task = if let Some(due) = next {
                match receiver.recv_timeout(due.saturating_duration_since(Instant::now())) {
                    Ok(task) => task,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            } else if let Ok(task) = receiver.recv() {
                task
            } else {
                break;
            };
            match task {
                Task::Record(start, record) => {
                    if self.cleared.is_some_and(|when| start < when) {
                        continue;
                    }
                    if let Ok(data) = &mut self.journal {
                        if data.push(record) {
                            self.flush.get_or_insert(Instant::now() + WRITE_INTERVAL);
                        }
                    } else {
                        self.dropped.fetch_add(1, Ordering::Relaxed);
                    }
                }
                Task::Snapshot(edit, reply) => {
                    let _ = reply.send(self.snapshot(edit));
                }
            }
        }
        self.flush(Instant::now());
    }

    fn flush(&mut self, now: Instant) {
        if self.flush.take().is_some()
            && let Ok(data) = &self.journal
            && data.save(self.storage).is_err()
        {
            self.flush = Some(now + WRITE_INTERVAL);
        }
    }

    fn next_sample(&mut self, now: Instant) -> Option<Instant> {
        let (last, cpu) = self.tracing?;
        let data = self.journal.as_mut().ok()?;
        let interval = Duration::from_millis(data.interval.into());
        if now < last + interval {
            return Some(last + interval);
        }
        let Some(counters) = (self.sample)() else {
            self.tracing = None;
            self.sample_failed = true;
            return None;
        };
        // 100% corresponds to one fully occupied logical processor.
        let elapsed = now.duration_since(last).as_secs_f64();
        let cpu_percent = counters
            .cpu_ms
            .checked_sub(cpu)
            .map(|delta| delta as f64 / (10.0 * elapsed));
        data.samples.push_front(Sample {
            time: timestamp(),
            cpu_percent,
            resident_bytes: counters.resident_bytes,
        });
        data.samples.truncate(MAX_SAMPLES);
        self.tracing = Some((now, counters.cpu_ms));
        self.flush.get_or_insert(now + WRITE_INTERVAL);
        Some(now + interval)
    }

    fn snapshot(&mut self, edit: Option<Edit>) -> Result<Value> {
        if self.journal.is_err() {
            self.journal = Journal::load(self.storage);
        }
        if let Some(edit) = edit {
            let mut next = self.journal.clone().or_else(|error| {
                if matches!(edit, Edit::Clear) {
                    Ok(Journal::default())
                } else {
                    Err(error)
                }
            })?;
            let mut tracing = self.tracing;
            match edit {
                Edit::Level { channel, level } => match channel {
                    Channel::Runtime => next.runtime = level,
                    Channel::Player => next.player = level,
                },
                Edit::Performance { enabled, interval } => {
                    if !matches!(interval, 250 | 1000 | 5000) {
                        return Err("采样间隔无效".into());
                    }
                    next.interval = interval;
                    tracing = if enabled {
                        Some((
                            Instant::now(),
                            (self.sample)().ok_or("当前无法读取进程性能")?.cpu_ms,
                        ))
                    } else {
                        None
                    };
                }
                Edit::Clear => {
                    tracing = None;
                    next.records.clear();
                    next.samples.clear();
                }
            }
            // Publish changes only after the encrypted replacement succeeds.
            next.save(self.storage)?;
            if matches!(edit, Edit::Clear) {
                self.cleared = Some(Instant::now());
                self.dropped.store(0, Ordering::Relaxed);
            }
            if !matches!(edit, Edit::Level { .. }) {
                self.sample_failed = false;
            }
            self.journal = Ok(next);
            self.tracing = tracing;
            self.flush = None;
        } else {
            self.flush(Instant::now());
        }
        let data = self.journal.as_ref().map_err(Clone::clone)?;
        Ok(json!({
            "platform": std::env::consts::OS, "arch": std::env::consts::ARCH,
            "runtime": data.runtime, "player": data.player, "interval": data.interval,
            "records": data.records, "samples": data.samples, "tracing": self.tracing.is_some(),
            "storageError": self.flush.is_some(), "sampleFailed": self.sample_failed,
            "dropped": self.dropped.load(Ordering::Relaxed),
        }))
    }
}
