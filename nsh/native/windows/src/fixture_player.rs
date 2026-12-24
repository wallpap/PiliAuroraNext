use std::{
    borrow::Cow,
    collections::VecDeque,
    ffi::c_void,
    fmt::Write as _,
    path::{Path, PathBuf},
    ptr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    thread::{self, JoinHandle, Thread},
    time::{Duration, Instant},
};

use nsh_platform_windows::{
    NativeComponent, Placement,
    windows::{
        Win32::Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            Direct3D11::{
                D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                D3D11_SDK_VERSION, D3D11CreateDevice, ID3D11Device, ID3D11Texture2D,
            },
            DirectComposition::{
                IDCompositionDesktopDevice, IDCompositionVisual2, IDCompositionVisual3,
            },
            Dxgi::{
                Common::{DXGI_ALPHA_MODE_IGNORE, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC},
                DXGI_PRESENT, DXGI_SCALING_STRETCH, DXGI_SWAP_CHAIN_DESC1,
                DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL, DXGI_USAGE_RENDER_TARGET_OUTPUT, IDXGIDevice,
                IDXGIFactory2, IDXGISwapChain1,
            },
        },
        core::{Interface, Result as WinResult},
    },
};
use preview_contract::profile::DanmakuPreferences;
use preview_contract::vod::{
    Catalog, DanmakuTrack, MediaKind, MediaPlan, PlacedDanmaku, USER_AGENT,
};
use serde_json::{Value, json};
use url::Url;

use crate::mpv::{
    EVENT_COMMAND_REPLY, EVENT_END_FILE, EVENT_FILE_LOADED, EVENT_PLAYBACK_RESTART,
    EVENT_START_FILE, Mpv,
};

const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);
const DANMAKU_INTERVAL: Duration = Duration::from_nanos(1_000_000_000 / 60);

fn next_overlay_tick(previous: Instant, now: Instant) -> Instant {
    // Preserve cadence across small wakeup delays, skip missed frames after stalls.
    let next = previous + DANMAKU_INTERVAL;
    if next <= now || previous > now {
        now + DANMAKU_INTERVAL
    } else {
        next
    }
}
const LOAD_TIMEOUT: Duration = Duration::from_secs(15);
const DANMAKU_COMMAND: u64 = u64::MAX;
const FIT_COMMAND: u64 = u64::MAX - 1;

#[derive(Clone, Copy)]
pub(crate) struct OutputSize {
    width: u32,
    height: u32,
}

impl OutputSize {
    pub const HD: Self = Self {
        width: 1280,
        height: 720,
    };
    pub const QHD: Self = Self {
        width: 2560,
        height: 1440,
    };
    pub const UHD: Self = Self {
        width: 3840,
        height: 2160,
    };
}

pub(crate) struct FixtureSurface {
    input: Input,
    pending: Option<Command>,
    last_ticket: u32,
    output_size: OutputSize,
    publish: PublishState,
    visual: Option<VideoVisual>,
    placed: Option<Placement>,
    player: Option<Worker>,
}

#[derive(Clone)]
pub(crate) enum Input {
    Fixture {
        directory: PathBuf,
        has_alternate: bool,
    },
    Vod {
        catalog: Arc<Catalog>,
        muted: bool,
    },
}

impl FixtureSurface {
    pub fn new(input: Input, output_size: OutputSize, publish: PublishState) -> Self {
        Self {
            input,
            pending: None,
            last_ticket: 0,
            output_size,
            publish,
            visual: None,
            placed: None,
            player: None,
        }
    }

    fn attach(
        &mut self,
        compositor: &IDCompositionDesktopDevice,
    ) -> Result<IDCompositionVisual2, String> {
        let (device, swap_chain) =
            create_output(self.output_size).map_err(|error| error.to_string())?;
        eprintln!(
            "fixture-output-size={}x{}",
            self.output_size.width, self.output_size.height,
        );
        // SAFETY: the new visual belongs to NSH's compositor on the UI thread.
        let (clip, content) = unsafe {
            let clip = compositor
                .CreateVisual()
                .map_err(|error| error.to_string())?;
            let content = compositor
                .CreateVisual()
                .map_err(|error| error.to_string())?;
            content
                .SetContent(&swap_chain)
                .map_err(|error| error.to_string())?;
            clip.AddVisual(&content, false, None)
                .map_err(|error| error.to_string())?;
            (clip, content)
        };
        let worker = Worker::start(device, swap_chain, self.input.clone(), self.publish.clone())?;
        if let Some(command) = self.pending.take() {
            worker.send(command);
        }
        self.player = Some(worker);
        self.visual = Some(VideoVisual {
            clip: clip.clone(),
            content,
        });
        Ok(clip)
    }
}

impl NativeComponent for FixtureSurface {
    fn composed(&self) -> bool {
        true
    }

    fn visual(&mut self, compositor: &IDCompositionDesktopDevice) -> Option<IDCompositionVisual2> {
        match self.attach(compositor) {
            Ok(visual) => Some(visual),
            Err(error) => {
                eprintln!("fixture-playback-error={error}");
                (self.publish)(json!({
                    "generation": self.last_ticket,
                    "source": "primary", "ready": false, "playing": false,
                    "durationMs": 0, "positionMs": 0, "failed": true,
                    "message": "无法创建视频输出"
                }));
                None
            }
        }
    }

    fn placed(&mut self, placement: Option<Placement>) {
        if self.placed == placement {
            return;
        }
        self.placed = placement;
        let (Some(placement), Some(visual)) = (placement, &self.visual) else {
            return;
        };
        let mut transform = placement.matrix;
        let scale_x = placement.size.0 as f32 / self.output_size.width as f32;
        let scale_y = placement.size.1 as f32 / self.output_size.height as f32;
        transform.M11 *= scale_x;
        transform.M12 *= scale_x;
        transform.M21 *= scale_y;
        transform.M22 *= scale_y;
        // SAFETY: NSH calls placement on the owner thread before composition commit.
        let place = || unsafe {
            visual.content.SetTransform2(&transform)?;
            visual.clip.SetClip2(&placement.clip)?;
            visual
                .content
                .cast::<IDCompositionVisual3>()?
                .SetOpacity2(placement.alpha)
        };
        if let Err(error) = place() {
            eprintln!("fixture-placement-error={error}");
        }
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        let (Input::Vod { catalog, .. }, "plan") = (&self.input, name) else {
            return;
        };
        let Some(request) = value.filter(|request| !request.is_null()) else {
            self.pending = None;
            if self.last_ticket != 0
                && let Some(player) = &self.player
            {
                player.send(Command::Clear);
            }
            return;
        };
        let Some(ticket) = request["ticket"]
            .as_u64()
            .and_then(|value| u32::try_from(value).ok())
        else {
            return;
        };
        if ticket <= self.last_ticket {
            return;
        }
        self.last_ticket = ticket;
        let loading = match catalog.take_plan(ticket) {
            Some(media) => {
                let mut load = Load::new(
                    Source::Media(media),
                    u64::from(ticket),
                    request["positionMs"].as_u64().unwrap_or_default() as f64 / 1000.0,
                    request["autoplay"].as_bool().unwrap_or_default(),
                );
                load.speed = request["speed"]
                    .as_f64()
                    .filter(|speed| (0.25..=4.0).contains(speed))
                    .unwrap_or(1.0);
                load.volume = request["volume"]
                    .as_f64()
                    .unwrap_or(100.0)
                    .clamp(0.0, 100.0);
                Command::Open(load)
            }
            None => Command::Expired(ticket),
        };
        if let Some(player) = &self.player {
            player.send(loading);
        } else {
            self.pending = Some(loading);
        }
    }

    fn command(&mut self, name: &str, args: &Value) {
        let Some(player) = &self.player else {
            return;
        };
        let Some(generation) = args["generation"].as_u64() else {
            return;
        };
        if name == "info" {
            if let Some(request) = args["request"].as_u64() {
                player.send(Command::Info {
                    generation,
                    request,
                });
            }
            return;
        }
        if name == "fit" {
            if let (Some(width), Some(height)) = (args["width"].as_f64(), args["height"].as_f64())
                && [width, height].iter().all(|v| *v > 0.0 && *v <= 16.0)
            {
                player.send(Command::Fit {
                    generation,
                    width,
                    height,
                });
            }
            return;
        }
        if name == "danmaku" {
            player.send(Command::Danmaku {
                generation,
                enabled: args["enabled"].as_bool().unwrap_or_default(),
                options: args["options"]
                    .as_str()
                    .and_then(|s| serde_json::from_str::<DanmakuPreferences>(s).ok())
                    .filter(|value| value.validate().is_ok())
                    .unwrap_or_default(),
            });
            return;
        }
        let action = match name {
            "toggle" => return player.send(Command::Toggle(generation)),
            "pause" => Action::Pause,
            "set-playing" => {
                let Some(playing) = args["playing"].as_bool() else {
                    return;
                };
                Action::SetPlaying(playing)
            }
            "switch-source" => Action::SwitchSource,
            "speed" => {
                let Some(value) = args["speed"]
                    .as_f64()
                    .filter(|value| (0.25..=4.0).contains(value))
                else {
                    return;
                };
                Action::Speed(value)
            }
            "volume" => {
                let Some(value) = args["volume"]
                    .as_f64()
                    .filter(|value| (0.0..=100.0).contains(value))
                else {
                    return;
                };
                Action::Volume(value)
            }
            "seek" => {
                let Some(position_ms) = args["positionMs"]
                    .as_f64()
                    .filter(|value| value.is_finite())
                else {
                    return;
                };
                Action::Seek(position_ms / 1000.0)
            }
            _ => return,
        };
        player.send(Command::Control { generation, action });
    }
}

struct VideoVisual {
    clip: IDCompositionVisual2,
    content: IDCompositionVisual2,
}

fn create_output(size: OutputSize) -> WinResult<(ID3D11Device, IDXGISwapChain1)> {
    // SAFETY: the descriptor requests a regular flip-model composition swap
    // chain; the optional outputs refer to live local storage.
    unsafe {
        let mut device = None;
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            Default::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            None,
        )?;
        let device = device.expect("D3D11CreateDevice succeeded");
        let dxgi: IDXGIDevice = device.cast()?;
        let factory: IDXGIFactory2 = dxgi.GetAdapter()?.GetParent()?;
        let swap = factory.CreateSwapChainForComposition(
            &device,
            &DXGI_SWAP_CHAIN_DESC1 {
                Width: size.width,
                Height: size.height,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
                BufferCount: 2,
                Scaling: DXGI_SCALING_STRETCH,
                SwapEffect: DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
                AlphaMode: DXGI_ALPHA_MODE_IGNORE,
                ..Default::default()
            },
            None,
        )?;
        Ok((device, swap))
    }
}

enum Command {
    Info {
        generation: u64,
        request: u64,
    },
    Fit {
        generation: u64,
        width: f64,
        height: f64,
    },
    Control {
        generation: u64,
        action: Action,
    },
    Toggle(u64),
    Danmaku {
        generation: u64,
        enabled: bool,
        options: DanmakuPreferences,
    },
    Open(Load),
    Expired(u32),
    Clear,
    Stop,
}

enum Action {
    SetPlaying(bool),
    Pause,
    Seek(f64),
    Speed(f64),
    Volume(f64),
    SwitchSource,
    Open(Box<Load>),
    Clear,
}

#[derive(Default)]
struct Controls {
    pending_reply: bool,
    queued: VecDeque<Action>,
}

impl Controls {
    // A toggle is relative to the last requested state, including an outstanding
    // resume after seeking back from EOF. Two unsent toggles cancel each other.
    fn toggle(&mut self, playing: bool) {
        if let Some(index) = self
            .queued
            .iter()
            .position(|action| matches!(action, Action::SetPlaying(_)))
        {
            self.queued.remove(index);
        } else {
            self.queue(Action::SetPlaying(!playing));
        }
    }

    fn queue(&mut self, action: Action) {
        use Action::*;
        // Keep one pending value per control. Releasing a long press must
        // restore speed even when a pause, seek or volume edit is in flight.
        match (&action, self.queued.front()) {
            (Open(_) | Clear, _) => self.queued.clear(),
            (_, Some(Open(_) | Clear | SwitchSource)) => return,
            (SwitchSource, _) => self.queued.clear(),
            (Pause, _) => {
                self.queued
                    .retain(|old| matches!(old, Speed(_) | Volume(_)));
                self.queued.push_front(Pause);
                return;
            }
            (SetPlaying(_) | Seek(_), Some(Pause)) => return,
            _ => self
                .queued
                .retain(|old| std::mem::discriminant(old) != std::mem::discriminant(&action)),
        }
        self.queued.push_back(action);
    }

    fn take(&mut self) -> Option<Action> {
        if self.pending_reply {
            return None;
        }
        self.queued.pop_front()
    }
}

struct Worker {
    queue: Sender<Command>,
    thread: Option<JoinHandle<()>>,
}

pub(crate) type PublishState = Arc<dyn Fn(Value) + Send + Sync>;

impl Worker {
    fn start(
        device: ID3D11Device,
        swap: IDXGISwapChain1,
        input: Input,
        publish: PublishState,
    ) -> Result<Self, String> {
        let (queue, receiver) = mpsc::channel();
        let thread = thread::Builder::new()
            .name("preview-mpv".into())
            .spawn(move || {
                run_player(&device, &swap, input, &receiver, &publish);
            })
            .map_err(|error| error.to_string())?;
        Ok(Self {
            queue,
            thread: Some(thread),
        })
    }

    fn send(&self, command: Command) {
        let _ = self.queue.send(command);
        if let Some(thread) = &self.thread {
            thread.thread().unpark();
        }
    }
}

fn run_player(
    device: &ID3D11Device,
    swap: &IDXGISwapChain1,
    input: Input,
    commands: &Receiver<Command>,
    publish: &PublishState,
) {
    let (mut next, has_alternate, catalog, muted) = match input {
        Input::Fixture {
            directory,
            has_alternate,
        } => (
            Some(Load::new(Source::Fixture(directory, false), 1, 0.0, false)),
            has_alternate,
            None,
            true,
        ),
        Input::Vod { catalog, muted } => (None, false, Some(catalog), muted),
    };
    loop {
        let mut load = match next.take() {
            Some(load) => load,
            None => match commands.recv() {
                Ok(Command::Open(load)) => load,
                Ok(Command::Expired(ticket)) => {
                    publish_expired(ticket, publish);
                    continue;
                }
                Ok(
                    Command::Clear
                    | Command::Toggle(_)
                    | Command::Info { .. }
                    | Command::Control { .. }
                    | Command::Danmaku { .. }
                    | Command::Fit { .. },
                ) => continue,
                Ok(Command::Stop) | Err(_) => break,
            },
        };
        let mut controls = Controls::default();
        let options = (has_alternate, catalog.as_ref(), muted);
        match playback(
            device,
            swap,
            options,
            commands,
            publish,
            &mut load,
            &mut controls,
        ) {
            Ok(Some(ticket)) => publish_expired(ticket, publish),
            Ok(None) => {
                eprintln!("fixture-player-released");
                break;
            }
            Err(error) => {
                if let Some(Action::Open(waiting)) = controls.queued.pop_front() {
                    next = Some(*waiting);
                }
                eprintln!("fixture-playback-error={error}");
                load.phase = LoadPhase::Requested;
                let message = if catalog.is_none() {
                    &error
                } else {
                    "播放失败，请重试"
                };
                publish(load.snapshot(false, 0.0, 0.0, message, true));
            }
        }
        eprintln!("fixture-player-released");
        if catalog.is_none() {
            break;
        }
    }
}

fn publish_expired(ticket: u32, publish: &PublishState) {
    publish(json!({
        "generation": ticket, "source": "", "ready": false, "playing": false,
        "durationMs": 0, "positionMs": 0, "failed": true, "message": "播放地址已失效，请重试"
    }));
}

// Mirrors PlaybackMediaAnchor in lib/plugin/pl_player/playback/media_clock.dart.
struct MediaAnchor {
    observed: Instant,
    seconds: f64,
    rate: f64,
}

impl MediaAnchor {
    // window_screen.dart spreads small time-pos corrections over successive frames.
    fn frame(&self, now: Instant, previous: &mut Option<(Instant, f64)>) -> f64 {
        let mut position = self.position(now);
        if let Some((time, last)) = *previous {
            let elapsed = now.duration_since(time);
            if self.rate == 0.0 {
                position = last;
            } else if elapsed <= Duration::from_millis(50)
                && now.duration_since(self.observed) < Duration::from_millis(500)
            {
                let advance = elapsed.as_secs_f64() * self.rate;
                let projected = last + advance;
                let error = position - projected;
                if error.abs() <= 0.1 * self.rate {
                    position = projected + error.clamp(-0.05 * advance, 0.05 * advance);
                }
            }
            position = position.max(last);
        }
        *previous = Some((now, position));
        position
    }

    fn position(&self, now: Instant) -> f64 {
        let age = now
            .duration_since(self.observed)
            .min(Duration::from_millis(500));
        self.seconds + age.as_secs_f64() * self.rate
    }

    fn sample(mpv: &Mpv, playing: bool) -> Option<Self> {
        let speed = mpv.try_number(c"speed")?;
        let seconds = mpv.try_number(c"time-pos")?;
        let observed = Instant::now();
        if !(speed > 0.0 && speed.is_finite() && seconds.is_finite() && seconds >= 0.0)
            || mpv.flag(c"seeking")
            || mpv.try_number(c"speed")? != speed
        {
            return None;
        }
        let advancing = playing
            && !mpv.flag(c"pause")
            && !mpv.flag(c"paused-for-cache")
            && !mpv.flag(c"eof-reached");
        Some(Self {
            observed,
            seconds,
            rate: if advancing { speed } else { 0.0 },
        })
    }
}

#[derive(Default)]
struct DanmakuOverlay {
    generation: u64,
    requested_segment: Option<u32>,
    pending: Option<Receiver<Vec<PlacedDanmaku>>>,
    options: DanmakuPreferences,
    track: DanmakuTrack,
    visible: String,
    scratch: String,
    drawing: Option<(u64, bool)>,
    reported_generation: u64,
    enabled: bool,
}

impl DanmakuOverlay {
    fn collect(&mut self, generation: u64) -> bool {
        match self.pending.as_ref().map(Receiver::try_recv) {
            Some(Ok(entries)) => {
                if self.generation == generation && self.requested_segment.is_some() {
                    self.track.replace(entries);
                }
            }
            Some(Err(mpsc::TryRecvError::Disconnected)) => {}
            _ => return false,
        }
        self.pending = None;
        true
    }

    fn update(&mut self, mpv: &Mpv, load: &Load, catalog: &Arc<Catalog>, position_ms: u64) {
        let Source::Media(media) = &load.source else {
            return;
        };
        if media.kind != MediaKind::Vod {
            return;
        }
        if self.generation != load.generation {
            self.generation = load.generation;
            self.requested_segment = None;
            self.track = DanmakuTrack::default();
        }
        let segment = DanmakuTrack::segment_for(position_ms);
        if self.enabled && self.pending.is_none() && self.requested_segment != segment {
            self.requested_segment = segment;
            self.pending = segment.and_then(|segment| {
                let (send, receive) = mpsc::channel();
                let catalog = catalog.clone();
                let cid = media.cid.clone();
                let options = self.options.clone();
                let owner = thread::current();
                thread::Builder::new()
                    .name("vod-danmaku".into())
                    .spawn(move || {
                        let _ =
                            send.send(catalog.danmaku(&cid, segment, &options).unwrap_or_default());
                        owner.unpark();
                    })
                    .ok()?;
                Some(receive)
            });
        }
        self.show(mpv, position_ms);
    }

    fn show(&mut self, mpv: &Mpv, position_ms: u64) {
        if self.drawing.is_some() {
            return;
        }
        let frame = &mut self.scratch;
        frame.clear();
        if self.enabled {
            let weight = (u16::from(self.options.font_weight.unwrap_or(6)) + 1) * 100;
            // ASS specifies the outer border, Canvas centers the stroke on the glyph.
            let border = self.options.stroke_width.unwrap_or(2.5) / 2.0;
            for entry in self.track.frame(position_ms) {
                let elapsed = position_ms - u64::from(entry.position_ms);
                let (anchor, x) = if entry.mode == 1 {
                    (7, entry.rolling_x(elapsed))
                } else {
                    (8, 640)
                };
                let [alpha, red, green, blue] = entry.argb.to_be_bytes();
                let _ = write!(
                    frame,
                    "{{\\an{anchor}\\pos({x},{})\\fs{}\\b{weight}\\bord{border}\\1c&H{blue:02X}{green:02X}{red:02X}&\\alpha&H{:02X}&}}",
                    entry.y,
                    entry.font_size,
                    255 - alpha
                );
                frame.extend(entry.content.chars().map(|ch| match ch {
                    '{' => '｛',
                    '}' => '｝',
                    '\\' => '＼',
                    ch => ch,
                }));
                frame.push('\n');
            }
        }
        if self.visible != *frame {
            let (format, content) = if frame.is_empty() {
                ("none", "")
            } else {
                ("ass-events", frame.as_str())
            };
            match mpv.command(
                DANMAKU_COMMAND,
                &["osd-overlay", "1", format, content, "1280", "720"],
            ) {
                Ok(()) => {
                    self.drawing = Some((self.generation, !frame.is_empty()));
                    std::mem::swap(&mut self.visible, frame);
                }
                Err(error) => eprintln!("fixture-danmaku-error={error}"),
            }
        }
    }

    fn finish_draw(&mut self, mpv: &Mpv, error: i32) {
        if let Some((generation, shown)) = self.drawing.take() {
            if let Err(error) = mpv.check(error, "osd-overlay") {
                eprintln!("fixture-danmaku-error={error}");
            } else if shown && self.reported_generation != generation {
                self.reported_generation = generation;
                eprintln!("fixture-danmaku-overlay generation={generation}");
            }
        }
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.send(Command::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

struct Wakeup {
    thread: Thread,
    frame: AtomicBool,
}

unsafe extern "C" fn wake_events(context: *mut c_void) {
    // SAFETY: playback keeps this allocation until after all callbacks retire.
    unsafe { &*context.cast::<Wakeup>() }.thread.unpark();
}

unsafe extern "C" fn wake_frame(context: *mut c_void) {
    // SAFETY: playback keeps this allocation until after all callbacks retire.
    let wakeup = unsafe { &*context.cast::<Wakeup>() };
    wakeup.frame.store(true, Ordering::Release);
    wakeup.thread.unpark();
}

enum Source {
    Fixture(PathBuf, bool),
    Media(MediaPlan),
}

impl Source {
    fn name(&self) -> String {
        match self {
            Self::Fixture(_, false) => "primary".into(),
            Self::Fixture(_, true) => "alternate".into(),
            Self::Media(media) => format!("{}:{}", media.bvid, media.cid),
        }
    }

    fn other(&self) -> Self {
        match self {
            Self::Fixture(input, alternate) => Self::Fixture(input.clone(), !alternate),
            Self::Media(_) => unreachable!("only fixtures have an alternate"),
        }
    }

    fn live(&self) -> bool {
        matches!(self, Self::Media(media) if media.kind == MediaKind::Live)
    }

    fn local(&self) -> bool {
        !matches!(self, Self::Media(media) if media.kind != MediaKind::Offline)
    }

    fn tracks(&self) -> Result<(String, Option<String>), String> {
        match self {
            Self::Fixture(input, alternate) => {
                let directory = if *alternate {
                    input.join("alternate")
                } else {
                    input.clone()
                };
                Ok((
                    directory
                        .join("video.mp4")
                        .into_os_string()
                        .into_string()
                        .map_err(|_| "Invalid video path")?,
                    Some(
                        directory
                            .join("audio.m4a")
                            .into_os_string()
                            .into_string()
                            .map_err(|_| "Invalid audio path")?,
                    ),
                ))
            }
            Self::Media(media) => Ok((media.video.clone(), media.audio.clone())),
        }
    }
}

enum LoadPhase {
    Idle,
    Requested,
    Opening(i64),
    RestartAtZero,
    AwaitingFrame(i64),
    Ready(i64),
}

// The swap chain is always 16:9; NSH then maps it to the actual viewport.
// mpv scales relative to a contained image, not to the whole swap chain.
// Keep this separate from scrubbing so a resize can never replace a seek.
struct Picture {
    width: f64,
    height: f64,
    applied: [f64; 2],
    target: [f64; 2],
}

impl Picture {
    fn new() -> Self {
        Self {
            width: 0.0,
            height: 0.0,
            applied: [1.0; 2],
            target: [1.0; 2],
        }
    }

    fn fit(&mut self, width: f64, height: f64) {
        if self.width <= 0.0 || self.height <= 0.0 {
            return;
        }
        let ratio = self.width / self.height * 9.0 / 16.0;
        self.target =
            [width / ratio.min(1.0), height * ratio.max(1.0)].map(|scale| scale.clamp(0.001, 64.0));
    }

    fn next(&mut self) -> Option<(&'static str, f64)> {
        for (axis, name) in ["video-scale-x", "video-scale-y"].into_iter().enumerate() {
            if (self.applied[axis] - self.target[axis]).abs() > 0.00001 {
                self.applied[axis] = self.target[axis];
                return Some((name, self.target[axis]));
            }
        }
        None
    }
}

struct Load {
    source: Source,
    picture: Picture,
    generation: u64,
    started: Instant,
    phase: LoadPhase,
    position: f64,
    autoplay: bool,
    speed: f64,
    volume: f64,
}

fn same_local_track(actual: &str, expected: &str) -> bool {
    // mpv can report an opened file URL as a native path, while retaining
    // the URL for the selected external audio track.
    fn local_path(value: &str) -> Option<Cow<'_, Path>> {
        if value.starts_with("file:") {
            Url::parse(value).ok()?.to_file_path().ok().map(Cow::Owned)
        } else {
            Some(Cow::Borrowed(Path::new(value)))
        }
    }

    local_path(actual)
        .zip(local_path(expected))
        .is_some_and(|(actual, expected)| actual == expected)
}

impl Load {
    fn new(source: Source, generation: u64, position: f64, autoplay: bool) -> Self {
        Self {
            source,
            picture: Picture::new(),
            generation,
            started: Instant::now(),
            phase: LoadPhase::Requested,
            position,
            autoplay,
            speed: 1.0,
            volume: 100.0,
        }
    }

    fn ready(&self) -> bool {
        matches!(self.phase, LoadPhase::Ready(_))
    }

    fn open(&mut self, mpv: &Mpv, publish: &PublishState) -> Result<(), String> {
        self.started = Instant::now();
        self.load_file(mpv, publish)
    }

    fn load_file(&self, mpv: &Mpv, publish: &PublishState) -> Result<(), String> {
        let (video, audio) = self.source.tracks()?;
        // loadfile restores these per-file options on unload. Fixed-length
        // quoting preserves commas, spaces, and Unicode in the filename.
        let mut options = String::from("pause=yes,video-scale-x=1,video-scale-y=1");
        if let Some(audio) = audio {
            options.push_str(&format!(",audio-files-append=%{}%{audio}", audio.len()));
        }
        if let Source::Media(media) = &self.source {
            options.push_str(&format!(",speed={},volume={}", self.speed, self.volume));
            if media.kind != MediaKind::Offline {
                options.push_str(&format!(
                    ",network-timeout=10,referrer={},user-agent=%{}%{USER_AGENT}",
                    media.referer(),
                    USER_AGENT.len()
                ));
            }
            if !self.source.live() {
                options.push_str(&format!(",start={}", self.position));
            }
        }
        eprintln!(
            "fixture-source-loading generation={} source={}",
            self.generation,
            self.source.name()
        );
        let message = if matches!(self.source, Source::Media(_)) {
            "正在缓冲…"
        } else {
            "正在打开本地双轨样片…"
        };
        publish(self.snapshot(false, 0.0, 0.0, message, false));
        mpv.command(
            self.generation,
            &["loadfile", &video, "replace", "-1", &options],
        )
    }

    fn check_tracks(&self, mpv: &Mpv) -> Result<(), String> {
        let (video, audio) = self.source.tracks()?;
        let matches = |property, expected: &str| {
            mpv.string(property).is_some_and(|path| {
                if self.source.local() {
                    same_local_track(&path, expected)
                } else {
                    path == expected
                }
            })
        };
        let audio_matches = audio.as_deref().map_or_else(
            || {
                !self.source.live()
                    || mpv.string(c"current-tracks/audio/type").as_deref() == Some("audio")
            },
            |audio| matches(c"current-tracks/audio/external-filename", audio),
        );
        if !matches(c"path", &video) || !audio_matches {
            return Err(
                "The selected video and external audio do not match the requested fixture".into(),
            );
        }
        if audio.is_some() {
            eprintln!("fixture-external-audio-added");
        }
        Ok(())
    }

    fn snapshot(
        &self,
        playing: bool,
        duration: f64,
        position: f64,
        message: &str,
        failed: bool,
    ) -> Value {
        json!({
            "generation": self.generation,
            "source": self.source.name(),
            "ready": self.ready(),
            "videoWidth": self.picture.width,
            "videoHeight": self.picture.height,
            "playing": playing,
            "durationMs": duration * 1000.0,
            "positionMs": position * 1000.0,
            "message": message,
            "failed": failed,
        })
    }
}

// Only query playback properties on explicit request, on the owning worker.
// Do not expose path, track lists, metadata, headers or arbitrary property names.
fn playback_info(mpv: &Mpv, generation: u64, request: u64) -> Value {
    json!({
        "generation": generation,
        "request": request,
        "videoCodec": mpv.string(c"current-tracks/video/codec"),
        "frameRate": mpv.number(c"container-fps"),
        "videoBitrate": mpv.number(c"video-bitrate"),
        "hwdec": mpv.string(c"hwdec-current"),
        "pixelFormat": mpv.string(c"video-params/pixelformat"),
        "hardwarePixelFormat": mpv.string(c"video-params/hw-pixelformat"),
        "aspect": mpv.number(c"video-params/aspect"),
        "colorSpace": mpv.string(c"video-params/colormatrix"),
        "colorRange": mpv.string(c"video-params/colorlevels"),
        "gamma": mpv.string(c"video-params/gamma"),
        "audioCodec": mpv.string(c"current-tracks/audio/codec"),
        "audioBitrate": mpv.number(c"audio-bitrate"),
        "sampleRate": mpv.number(c"audio-params/samplerate"),
        "sampleFormat": mpv.string(c"audio-params/format"),
        "channelLayout": mpv.string(c"audio-params/channels"),
        "channels": mpv.number(c"audio-params/channel-count"),
    })
}

fn playback(
    device: &ID3D11Device,
    swap: &IDXGISwapChain1,
    options: (bool, Option<&Arc<Catalog>>, bool),
    commands: &Receiver<Command>,
    publish: &PublishState,
    load: &mut Load,
    controls: &mut Controls,
) -> Result<Option<u32>, String> {
    let (has_alternate, catalog, muted) = options;
    let dll = std::env::current_exe()
        .map_err(|error| error.to_string())?
        .with_file_name("libmpv-2.dll");
    let wakeup = Box::new(Wakeup {
        thread: thread::current(),
        frame: AtomicBool::new(false),
    });
    let mut mpv = Mpv::open(&dll, device.as_raw(), muted)?;
    if muted {
        eprintln!("fixture-muted");
    }
    mpv.callbacks(
        Some(wake_events),
        Some(wake_frame),
        ptr::from_ref(wakeup.as_ref()).cast_mut().cast(),
    );
    eprintln!("fixture-player-created");
    load.open(&mpv, publish)?;
    controls.pending_reply = true;
    // A cache pause stops the clock, but controls and wakeups still follow intent.
    let mut play_when_ready = false;
    let mut danmaku = DanmakuOverlay::default();
    let mut next_progress = Instant::now();
    let mut next_danmaku = Instant::now();
    let mut anchor: Option<MediaAnchor> = None;
    let mut previous_frame = None;
    loop {
        while let Ok(command) = commands.try_recv() {
            match command {
                Command::Stop => return Ok(None),
                Command::Expired(ticket) => return Ok(Some(ticket)),
                Command::Open(next) => controls.queue(Action::Open(Box::new(next))),
                Command::Clear => controls.queue(Action::Clear),
                Command::Info {
                    generation,
                    request,
                } => {
                    if generation == load.generation && load.ready() {
                        publish(playback_info(&mpv, generation, request));
                    }
                }
                Command::Fit {
                    generation,
                    width,
                    height,
                } => {
                    if generation == load.generation && load.ready() {
                        load.picture.fit(width, height);
                    }
                }
                Command::Danmaku {
                    generation,
                    enabled,
                    options,
                } => {
                    if generation == load.generation && load.ready() {
                        if danmaku.options != options {
                            danmaku.options = options;
                            danmaku.requested_segment = None;
                            danmaku.track = DanmakuTrack::default();
                        }
                        danmaku.enabled = enabled;
                        next_danmaku = Instant::now();
                    }
                }
                Command::Toggle(generation) => {
                    if generation == load.generation && load.ready() {
                        controls.toggle(play_when_ready || load.autoplay);
                    }
                }
                Command::Control { generation, action }
                    if generation == load.generation && load.ready() =>
                {
                    match action {
                        Action::SwitchSource if !has_alternate => {}
                        Action::Seek(_) if load.source.live() => {}
                        Action::Speed(_) if load.source.live() => {}
                        Action::Volume(_) if muted => {}
                        _ => controls.queue(action),
                    }
                }
                Command::Control { .. } => {}
            }
        }
        if let Some(action) = controls.take() {
            // mpv can reorder overlapping async requests. Wait for each
            // command reply before admitting another one to the same client.
            let generation = load.generation;
            controls.pending_reply = true;
            match action {
                Action::SetPlaying(true) if !load.source.live() && mpv.flag(c"eof-reached") => {
                    previous_frame = None;
                    load.autoplay = true;
                    mpv.command(generation, &["seek", "0", "absolute+exact"])?;
                }
                Action::Pause | Action::SetPlaying(_) => {
                    load.autoplay = false;
                    play_when_ready = matches!(action, Action::SetPlaying(true));
                    let pause = if play_when_ready { "no" } else { "yes" };
                    mpv.command(generation, &["set", "pause", pause])?;
                    eprintln!("fixture-playing={play_when_ready}");
                }
                Action::Seek(position) => {
                    previous_frame = None;
                    let start = mpv.number(c"time-pos");
                    let end = position.clamp(0.0, mpv.number(c"duration").max(0.0));
                    mpv.command(generation, &["seek", &end.to_string(), "absolute+exact"])?;
                    eprintln!("fixture-seek from={} to={}", start * 1000.0, end * 1000.0);
                }
                Action::Speed(value) => {
                    mpv.command(generation, &["set", "speed", &value.to_string()])?;
                }
                Action::Volume(value) => {
                    mpv.command(generation, &["set", "volume", &value.to_string()])?;
                }
                Action::SwitchSource => {
                    *load = Load::new(load.source.other(), generation + 1, 0.0, false);
                    play_when_ready = false;
                    load.open(&mpv, publish)?;
                }
                Action::Open(next) => {
                    danmaku.enabled = false;
                    danmaku.show(&mpv, u64::MAX);
                    *load = *next;
                    play_when_ready = false;
                    load.open(&mpv, publish)?;
                }
                Action::Clear => {
                    // Keep the render context and swap chain for the next part.
                    load.phase = LoadPhase::Idle;
                    play_when_ready = false;
                    danmaku.enabled = false;
                    danmaku.show(&mpv, u64::MAX);
                    mpv.command(generation, &["stop"])?;
                }
            }
            next_progress = Instant::now();
            anchor = None;
            next_danmaku = next_progress;
        }
        while let Some(event) = mpv.event() {
            match event.id {
                EVENT_START_FILE if matches!(load.phase, LoadPhase::Requested) => {
                    if let Some(entry) = event.entry_id {
                        load.phase = LoadPhase::Opening(entry);
                    }
                }
                EVENT_FILE_LOADED => {
                    if let LoadPhase::Opening(entry) = load.phase {
                        // The media's actual duration can be shorter than a saved
                        // position. Reopen once before accepting a frame, keeping
                        // the same generation and first-frame deadline.
                        if load.position > 0.0 && !load.source.live() {
                            let duration = mpv.number(c"duration");
                            if duration > 0.0 && load.position >= duration {
                                load.phase = LoadPhase::RestartAtZero;
                                continue;
                            }
                        }
                        load.check_tracks(&mpv)?;
                        load.phase = LoadPhase::AwaitingFrame(entry);
                    }
                }
                EVENT_COMMAND_REPLY if event.userdata == FIT_COMMAND => {
                    controls.pending_reply = false;
                    if let Err(error) = mpv.check(event.error, "video scale") {
                        eprintln!("fixture-fit-error={error}");
                    } else if catalog.is_none() {
                        eprintln!(
                            "fixture-fit={:.0}x{:.0}",
                            load.picture.applied[0] * 1000.0,
                            load.picture.applied[1] * 1000.0
                        );
                    }
                }
                EVENT_COMMAND_REPLY if event.userdata == DANMAKU_COMMAND => {
                    danmaku.finish_draw(&mpv, event.error);
                    if !load.ready() {
                        danmaku.show(&mpv, u64::MAX);
                    }
                }
                EVENT_COMMAND_REPLY if event.userdata == load.generation => {
                    mpv.check(event.error, "mpv command")?;
                    controls.pending_reply = false;
                }
                EVENT_PLAYBACK_RESTART
                    if matches!(
                        load.phase,
                        LoadPhase::AwaitingFrame(_) | LoadPhase::Ready(_)
                    ) =>
                {
                    eprintln!("fixture-position-ms={}", mpv.number(c"time-pos") * 1000.0);
                    next_progress = Instant::now();
                    previous_frame = None;
                    anchor = None;
                    next_danmaku = next_progress;
                }
                EVENT_END_FILE => {
                    let entry = match load.phase {
                        LoadPhase::Opening(entry)
                        | LoadPhase::AwaitingFrame(entry)
                        | LoadPhase::Ready(entry) => Some(entry),
                        LoadPhase::Idle | LoadPhase::Requested | LoadPhase::RestartAtZero => None,
                    };
                    if entry.is_some() && entry == event.entry_id {
                        mpv.check(event.error, "mpv end-file")?;
                    }
                }
                _ => {}
            }
        }
        // A replacement must wait for the original loadfile reply. A newer
        // request already queued by the UI takes precedence over recovery.
        if matches!(load.phase, LoadPhase::RestartAtZero)
            && !controls.pending_reply
            && controls.queued.is_empty()
        {
            load.phase = LoadPhase::Requested;
            load.position = 0.0;
            load.load_file(&mpv, publish)?;
            controls.pending_reply = true;
        }
        if wakeup.frame.swap(false, Ordering::AcqRel) && mpv.frame_pending() {
            let first = match load.phase {
                LoadPhase::AwaitingFrame(entry) if mpv.next_frame_is_new()? => Some(entry),
                _ => None,
            };
            // SAFETY: this worker is the sole renderer and presenter; the
            // compositor retains only the swap chain, not the queried buffer.
            unsafe {
                let buffer: ID3D11Texture2D =
                    swap.GetBuffer(0).map_err(|error| error.to_string())?;
                mpv.render(buffer.as_raw())?;
                drop(buffer);
                swap.Present(0, DXGI_PRESENT(0))
                    .ok()
                    .map_err(|error| error.to_string())?;
            }
            if let Some(entry) = first {
                let paused = mpv.flag(c"pause");
                if !paused {
                    return Err("The requested fixture did not open paused".into());
                }
                load.phase = LoadPhase::Ready(entry);
                eprintln!("fixture-first-frame paused={paused}");
                previous_frame = None;
                let decoder = mpv.string(c"hwdec-current").unwrap_or_default();
                eprintln!("fixture-video-decoder={decoder}");
                let position = mpv.number(c"time-pos") * 1000.0;
                eprintln!(
                    "fixture-source-ready generation={} source={} paused={paused} positionMs={position:.0} elapsedMs={}",
                    load.generation,
                    load.source.name(),
                    load.started.elapsed().as_millis(),
                );
                next_progress = Instant::now();
                anchor = None;
                next_danmaku = next_progress;
            }
        }
        if load.ready() && !controls.pending_reply && controls.queued.is_empty() && load.autoplay {
            load.autoplay = false;
            play_when_ready = true;
            mpv.command(load.generation, &["set", "pause", "no"])?;
            controls.pending_reply = true;
            eprintln!("fixture-playing=true");
        }
        if load.ready()
            && !controls.pending_reply
            && controls.queued.is_empty()
            && let Some((property, value)) = load.picture.next()
        {
            mpv.command(FIT_COMMAND, &["set", property, &value.to_string()])?;
            controls.pending_reply = true;
        }
        if load.ready() && (danmaku.collect(load.generation) || Instant::now() >= next_danmaku) {
            let now = Instant::now();
            next_danmaku = next_overlay_tick(next_danmaku, now);
            if let Some(catalog) = catalog {
                if anchor.as_ref().is_none_or(|sample| {
                    now.duration_since(sample.observed) >= Duration::from_millis(100)
                        || !play_when_ready
                }) {
                    anchor = MediaAnchor::sample(&mpv, play_when_ready);
                }
                if let Some(sample) = &anchor {
                    let position = sample.frame(Instant::now(), &mut previous_frame);
                    danmaku.update(&mpv, load, catalog, (position * 1000.0).round() as u64);
                }
            }
        }
        if load.ready() && Instant::now() >= next_progress {
            let catalog_media = matches!(load.source, Source::Media(_));
            load.picture.width = mpv.number(c"dwidth");
            load.picture.height = mpv.number(c"dheight");
            let duration = mpv.number(c"duration");
            let ended = mpv.flag(c"eof-reached");
            let seeking = mpv.flag(c"seeking");
            play_when_ready &= !ended;
            let buffering = play_when_ready && (seeking || mpv.flag(c"paused-for-cache"));
            let playing = play_when_ready && !buffering && !mpv.flag(c"pause");
            // time-pos can be unavailable during a seek or a network stall.
            // Keep the last confirmed value for retries and window handoffs.
            if !seeking && let Some(position) = mpv.try_number(c"time-pos") {
                load.position = position.max(0.0);
            }
            let mut state = load.snapshot(
                playing,
                duration,
                load.position,
                if catalog_media {
                    ""
                } else {
                    "双轨样片已出画"
                },
                false,
            );
            state["playWhenReady"] = Value::Bool(play_when_ready || load.autoplay);
            state["buffering"] = Value::Bool(buffering);
            state["ended"] = Value::Bool(ended);
            if !load.source.live() {
                let buffered = mpv.number(c"demuxer-cache-time");
                if buffered.is_finite() && buffered > 0.0 {
                    state["bufferedMs"] = Value::from(buffered * 1000.0);
                }
            }
            publish(state);
            next_progress = Instant::now() + PROGRESS_INTERVAL;
        }
        if !controls.pending_reply && !controls.queued.is_empty() {
            continue;
        }
        // Timeout only refreshes the scrubber while playing. Native callbacks
        // wake rendering immediately and the paused worker sleeps indefinitely.
        if play_when_ready {
            let deadline = if danmaku.enabled {
                next_progress.min(next_danmaku)
            } else {
                next_progress
            };
            thread::park_timeout(deadline.saturating_duration_since(Instant::now()));
        } else if !matches!(load.phase, LoadPhase::Idle | LoadPhase::Ready(_)) {
            let remaining = LOAD_TIMEOUT.saturating_sub(load.started.elapsed());
            if remaining.is_zero() {
                return Err("Timed out waiting for the requested fixture's first frame".into());
            }
            thread::park_timeout(remaining);
        } else {
            thread::park();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Action, Controls, DANMAKU_INTERVAL, Picture, next_overlay_tick, same_local_track};
    use std::time::{Duration, Instant};

    #[test]
    fn overlay_smooths_discrete_samples_and_accepts_backward_seeks() {
        let observed = Instant::now();
        let sample = super::MediaAnchor {
            observed,
            seconds: 4.0,
            rate: 1.0,
        };
        let mut previous = Some((observed - Duration::from_millis(20), 4.01));
        assert!((sample.frame(observed, &mut previous) - 4.029).abs() < 1e-6);
        previous = None;
        assert_eq!(sample.frame(observed, &mut previous), 4.0);
    }

    #[test]
    fn overlay_interpolates_between_samples_and_limits_stale_motion() {
        let observed = Instant::now();
        let mut sample = super::MediaAnchor {
            observed,
            seconds: 12.0,
            rate: 1.5,
        };
        assert_eq!(sample.position(observed + Duration::from_millis(20)), 12.03);
        assert_eq!(sample.position(observed + Duration::from_secs(3)), 12.75);
        sample.rate = 0.0;
        assert_eq!(sample.position(observed + Duration::from_millis(80)), 12.0);
    }

    #[test]
    fn overlay_keeps_cadence_and_skips_missed_ticks() {
        let start = Instant::now();
        let late = start + Duration::from_millis(4);
        assert_eq!(next_overlay_tick(start, late), start + DANMAKU_INTERVAL);
        let resumed = start + Duration::from_secs(2);
        assert_eq!(
            next_overlay_tick(start, resumed),
            resumed + DANMAKU_INTERVAL
        );
    }

    #[test]
    fn fitting_uses_the_contained_image_and_coalesces_resizes_independently() {
        let mut picture = Picture::new();
        picture.width = 960.0;
        picture.height = 720.0;
        picture.fit(0.75, 1.0);
        assert_eq!(picture.next(), None);
        picture.fit(1.0, 0.5);
        assert_eq!(picture.next(), Some(("video-scale-x", 4.0 / 3.0)));
        picture.fit(1.0, 0.75);
        assert_eq!(picture.next(), Some(("video-scale-y", 0.75)));
        assert_eq!(picture.next(), None);
        picture.fit(0.75, 1.0);
        assert_eq!(picture.next(), Some(("video-scale-x", 1.0)));
        assert_eq!(picture.next(), Some(("video-scale-y", 1.0)));
    }

    #[test]
    fn offline_track_identity_accepts_file_urls_and_native_paths() {
        let file = "file:///C:/NSH%20Preview/%E7%A6%BB%E7%BA%BF%20%23/video.m4s";
        let path = r"C:\NSH Preview\离线 #\video.m4s";
        assert!(same_local_track(path, file));
        assert!(same_local_track(file, path));
        assert!(same_local_track(file, file));
        assert!(same_local_track(path, "C:/NSH Preview/离线 #/video.m4s"));
        assert!(!same_local_track(r"C:\other\video.m4s", file));
    }

    #[test]
    fn speed_restoration_survives_concurrent_controls_and_a_timer_pause() {
        let mut controls = Controls {
            pending_reply: true,
            ..Controls::default()
        };
        controls.queue(Action::Speed(3.0));
        controls.queue(Action::Volume(60.0));
        controls.queue(Action::Seek(11.0));
        controls.queue(Action::Speed(1.25));
        controls.queue(Action::Seek(20.0));
        controls.queue(Action::Volume(40.0));
        assert!(controls.take().is_none());
        controls.pending_reply = false;
        assert!(matches!(controls.take(), Some(Action::Speed(1.25))));
        assert!(matches!(controls.take(), Some(Action::Seek(20.0))));
        assert!(matches!(controls.take(), Some(Action::Volume(40.0))));
        assert!(controls.take().is_none());

        controls.toggle(false);
        controls.queue(Action::Pause);
        controls.queue(Action::Speed(1.0));
        controls.toggle(false);
        assert!(matches!(controls.take(), Some(Action::Pause)));
        assert!(matches!(controls.take(), Some(Action::Speed(1.0))));
        assert!(controls.take().is_none());
    }

    #[test]
    fn rapid_toggles_cancel_in_pairs_without_losing_interleaved_controls() {
        let mut controls = Controls {
            pending_reply: true,
            ..Controls::default()
        };
        controls.toggle(false);
        controls.queue(Action::Speed(1.0));
        controls.toggle(false);
        controls.queue(Action::Seek(8.0));
        assert!(controls.take().is_none());
        controls.pending_reply = false;
        assert!(matches!(controls.take(), Some(Action::Speed(1.0))));
        assert!(matches!(controls.take(), Some(Action::Seek(8.0))));
        assert!(controls.take().is_none());

        for _ in 0..3 {
            controls.toggle(false);
        }
        assert!(matches!(controls.take(), Some(Action::SetPlaying(true))));
        controls.pending_reply = true;
        controls.toggle(true);
        assert!(controls.take().is_none());
        controls.pending_reply = false;
        assert!(matches!(controls.take(), Some(Action::SetPlaying(false))));
        assert!(controls.take().is_none());
    }

    #[test]
    fn queued_switch_discards_old_source_controls_and_waits_for_the_reply() {
        let mut controls = Controls {
            pending_reply: true,
            ..Controls::default()
        };
        controls.queue(Action::Seek(4.5));
        controls.queue(Action::Speed(2.0));
        controls.queue(Action::SwitchSource);
        controls.toggle(true);
        assert!(controls.take().is_none());

        controls.pending_reply = false;
        assert!(matches!(controls.take(), Some(Action::SwitchSource)));
        assert!(controls.take().is_none());
    }

    #[test]
    fn withdrawing_a_plan_supersedes_old_controls_but_admits_the_next_load() {
        use super::{Load, Source};
        let load = || {
            Action::Open(Box::new(Load::new(
                Source::Fixture("fixture".into(), false),
                2,
                0.0,
                false,
            )))
        };
        let mut controls = Controls::default();
        controls.queue(load());
        controls.queue(Action::Clear);
        controls.toggle(true);
        assert!(matches!(controls.take(), Some(Action::Clear)));
        controls.queue(Action::Clear);
        controls.queue(load());
        assert!(matches!(controls.take(), Some(Action::Open(_))));
    }
}
