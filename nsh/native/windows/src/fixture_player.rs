use std::{
    ffi::c_void,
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
use serde_json::{Value, json};

use crate::mpv::{
    EVENT_COMMAND_REPLY, EVENT_END_FILE, EVENT_FILE_LOADED, EVENT_PLAYBACK_RESTART,
    EVENT_START_FILE, Mpv,
};

const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);
const LOAD_TIMEOUT: Duration = Duration::from_secs(15);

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
    input: PathBuf,
    has_alternate: bool,
    output_size: OutputSize,
    publish: PublishState,
    visual: Option<VideoVisual>,
    placed: Option<Placement>,
    player: Option<Worker>,
}

impl FixtureSurface {
    pub fn new(
        input: PathBuf,
        has_alternate: bool,
        output_size: OutputSize,
        publish: PublishState,
    ) -> Self {
        Self {
            input,
            has_alternate,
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
        self.player = Some(Worker::start(
            device,
            swap_chain,
            self.input.clone(),
            self.has_alternate,
            self.publish.clone(),
        )?);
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
                (self.publish)(Load::new(Source::Primary, 1).snapshot(false, 0.0, 0.0, &error));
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

    fn set_prop(&mut self, _name: &str, _value: Option<&Value>) {}

    fn command(&mut self, name: &str, args: &Value) {
        let Some(player) = &self.player else {
            return;
        };
        let Some(generation) = args["generation"].as_u64() else {
            return;
        };
        let action = match name {
            "toggle" => Action::Toggle,
            "switch-source" => Action::SwitchSource,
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
    Control { generation: u64, action: Action },
    Stop,
}

enum Action {
    Toggle,
    Seek(f64),
    SwitchSource,
}

#[derive(Default)]
struct Controls {
    pending_reply: bool,
    queued: Option<Action>,
}

impl Controls {
    fn queue(&mut self, action: Action) {
        // A queued switch replaces old-source controls. A burst of scrub or
        // play requests can retain one latest action while the native call runs.
        if !matches!(self.queued, Some(Action::SwitchSource)) {
            self.queued = Some(action);
        }
    }

    fn take(&mut self) -> Option<Action> {
        if self.pending_reply {
            return None;
        }
        self.queued.take()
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
        input: PathBuf,
        has_alternate: bool,
        publish: PublishState,
    ) -> Result<Self, String> {
        let (queue, receiver) = mpsc::channel();
        let thread = thread::Builder::new()
            .name("preview-mpv".into())
            .spawn(move || {
                let mut load = Load::new(Source::Primary, 1);
                if let Err(error) = playback(
                    device,
                    swap,
                    &input,
                    has_alternate,
                    receiver,
                    &publish,
                    &mut load,
                ) {
                    eprintln!("fixture-playback-error={error}");
                    load.phase = LoadPhase::Requested;
                    publish(load.snapshot(false, 0.0, 0.0, &error));
                }
                eprintln!("fixture-player-released");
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

#[derive(Clone, Copy)]
enum Source {
    Primary,
    Alternate,
}

impl Source {
    fn name(self) -> &'static str {
        match self {
            Self::Primary => "primary",
            Self::Alternate => "alternate",
        }
    }

    fn other(self) -> Self {
        match self {
            Self::Primary => Self::Alternate,
            Self::Alternate => Self::Primary,
        }
    }

    fn directory(self, input: &Path) -> PathBuf {
        match self {
            Self::Primary => input.to_path_buf(),
            Self::Alternate => input.join("alternate"),
        }
    }
}

enum LoadPhase {
    Requested,
    Opening(i64),
    AwaitingFrame(i64),
    Ready(i64),
}

struct Load {
    source: Source,
    generation: u64,
    started: Instant,
    phase: LoadPhase,
}

impl Load {
    fn new(source: Source, generation: u64) -> Self {
        Self {
            source,
            generation,
            started: Instant::now(),
            phase: LoadPhase::Requested,
        }
    }

    fn ready(&self) -> bool {
        matches!(self.phase, LoadPhase::Ready(_))
    }

    fn open(&self, mpv: &Mpv, input: &Path, publish: &PublishState) -> Result<(), String> {
        let directory = self.source.directory(input);
        let video = directory.join("video.mp4");
        let audio = directory.join("audio.m4a");
        let video = video.to_str().ok_or("Invalid video path")?;
        let audio = audio.to_str().ok_or("Invalid audio path")?;
        // loadfile restores these per-file options on unload. Fixed-length
        // quoting preserves commas, spaces, and Unicode in the filename.
        let options = format!("pause=yes,audio-files-append=%{}%{audio}", audio.len());
        eprintln!(
            "fixture-source-loading generation={} source={}",
            self.generation,
            self.source.name()
        );
        publish(self.snapshot(false, 0.0, 0.0, "正在打开本地双轨样片…"));
        mpv.command(
            self.generation,
            &["loadfile", video, "replace", "-1", &options],
        )
    }

    fn check_tracks(&self, mpv: &Mpv, input: &Path) -> Result<(), String> {
        let directory = self.source.directory(input);
        let matches = |property, name| {
            mpv.string(property)
                .is_some_and(|path| Path::new(&path) == directory.join(name))
        };
        if !matches(c"path", "video.mp4")
            || !matches(c"current-tracks/audio/external-filename", "audio.m4a")
        {
            return Err(
                "The selected video and external audio do not match the requested fixture".into(),
            );
        }
        eprintln!("fixture-external-audio-added");
        Ok(())
    }

    fn snapshot(&self, playing: bool, duration: f64, position: f64, message: &str) -> Value {
        json!({
            "generation": self.generation,
            "source": self.source.name(),
            "ready": self.ready(),
            "playing": playing,
            "durationMs": duration * 1000.0,
            "positionMs": position * 1000.0,
            "message": message,
        })
    }
}

fn playback(
    device: ID3D11Device,
    swap: IDXGISwapChain1,
    input: &Path,
    has_alternate: bool,
    commands: Receiver<Command>,
    publish: &PublishState,
    load: &mut Load,
) -> Result<(), String> {
    let dll = std::env::current_exe()
        .map_err(|error| error.to_string())?
        .with_file_name("libmpv-2.dll");
    let input = std::path::absolute(input).map_err(|error| error.to_string())?;
    let wakeup = Box::new(Wakeup {
        thread: thread::current(),
        frame: AtomicBool::new(false),
    });
    let mut mpv = Mpv::open(&dll, device.as_raw())?;
    mpv.callbacks(
        Some(wake_events),
        Some(wake_frame),
        ptr::from_ref(wakeup.as_ref()).cast_mut().cast(),
    );
    eprintln!("fixture-player-created");
    load.open(&mpv, &input, publish)?;
    let mut controls = Controls {
        pending_reply: true,
        ..Controls::default()
    };
    let mut playing = false;
    let mut next_progress = Instant::now();
    loop {
        while let Ok(command) = commands.try_recv() {
            let Command::Control { generation, action } = command else {
                return Ok(());
            };
            if generation == load.generation && load.ready() {
                if matches!(action, Action::SwitchSource) && !has_alternate {
                    continue;
                }
                controls.queue(action);
            }
        }
        if let Some(action) = controls.take() {
            // mpv can reorder overlapping async requests. Wait for each
            // command reply before admitting another one to the same client.
            let generation = load.generation;
            controls.pending_reply = true;
            match action {
                Action::Toggle => {
                    playing = !playing;
                    let pause = if playing { "no" } else { "yes" };
                    mpv.command(generation, &["set", "pause", pause])?;
                    eprintln!("fixture-playing={playing}");
                }
                Action::Seek(position) => {
                    let start = mpv.number(c"time-pos");
                    let end = position.clamp(0.0, mpv.number(c"duration").max(0.0));
                    mpv.command(generation, &["seek", &end.to_string(), "absolute+exact"])?;
                    eprintln!("fixture-seek from={} to={}", start * 1000.0, end * 1000.0);
                }
                Action::SwitchSource => {
                    *load = Load::new(load.source.other(), generation + 1);
                    playing = false;
                    load.open(&mpv, &input, publish)?;
                }
            }
            next_progress = Instant::now();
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
                        load.check_tracks(&mpv, &input)?;
                        load.phase = LoadPhase::AwaitingFrame(entry);
                    }
                }
                EVENT_COMMAND_REPLY if event.userdata == load.generation => {
                    mpv.check(event.error, "mpv command")?;
                    controls.pending_reply = false;
                }
                EVENT_PLAYBACK_RESTART
                    if !matches!(load.phase, LoadPhase::Requested | LoadPhase::Opening(_)) =>
                {
                    eprintln!("fixture-position-ms={}", mpv.number(c"time-pos") * 1000.0);
                    next_progress = Instant::now();
                }
                EVENT_END_FILE => {
                    let entry = match load.phase {
                        LoadPhase::Opening(entry)
                        | LoadPhase::AwaitingFrame(entry)
                        | LoadPhase::Ready(entry) => Some(entry),
                        LoadPhase::Requested => None,
                    };
                    if entry.is_some() && entry == event.entry_id {
                        mpv.check(event.error, "mpv end-file")?;
                    }
                }
                _ => {}
            }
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
                let paused = mpv.string(c"pause").as_deref() == Some("yes");
                if !paused {
                    return Err("The requested fixture did not open paused".into());
                }
                load.phase = LoadPhase::Ready(entry);
                eprintln!("fixture-first-frame paused={paused}");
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
            }
        }
        if load.ready() && Instant::now() >= next_progress {
            publish(load.snapshot(
                playing,
                mpv.number(c"duration"),
                mpv.number(c"time-pos"),
                "双轨样片已出画",
            ));
            next_progress = Instant::now() + PROGRESS_INTERVAL;
        }
        if !controls.pending_reply && controls.queued.is_some() {
            continue;
        }
        // Timeout only refreshes the scrubber while playing. Native callbacks
        // wake rendering immediately and the paused worker sleeps indefinitely.
        if playing {
            thread::park_timeout(next_progress.saturating_duration_since(Instant::now()));
        } else if !load.ready() {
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
    use super::{Action, Controls};

    #[test]
    fn queued_switch_discards_old_source_controls_and_waits_for_the_reply() {
        let mut controls = Controls {
            pending_reply: true,
            ..Controls::default()
        };
        controls.queue(Action::Seek(4.5));
        controls.queue(Action::SwitchSource);
        controls.queue(Action::Toggle);
        assert!(controls.take().is_none());

        controls.pending_reply = false;
        assert!(matches!(controls.take(), Some(Action::SwitchSource)));
        assert!(controls.take().is_none());
    }
}
