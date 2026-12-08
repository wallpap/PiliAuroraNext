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
    EVENT_COMMAND_REPLY, EVENT_END_FILE, EVENT_FILE_LOADED, EVENT_PLAYBACK_RESTART, Mpv,
};

const AUDIO_ADD: u64 = 2;
const WIDTH: u32 = 1280;
const HEIGHT: u32 = 720;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);

pub(crate) struct FixtureSurface {
    input: PathBuf,
    publish: PublishState,
    visual: Option<VideoVisual>,
    placed: Option<Placement>,
    player: Option<Worker>,
}

impl FixtureSurface {
    pub fn new(input: PathBuf, publish: PublishState) -> Self {
        Self {
            input,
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
        let (device, swap_chain) = create_output().map_err(|error| error.to_string())?;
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
                (self.publish)(state(false, 0.0, 0.0, &error));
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
        let scale_x = placement.size.0 as f32 / WIDTH as f32;
        let scale_y = placement.size.1 as f32 / HEIGHT as f32;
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
        let command = match name {
            "toggle" => Command::Toggle,
            "seek" => {
                let Some(position_ms) = args.as_f64().filter(|value| value.is_finite()) else {
                    return;
                };
                Command::Seek(position_ms / 1000.0)
            }
            _ => return,
        };
        player.send(command);
    }
}

struct VideoVisual {
    clip: IDCompositionVisual2,
    content: IDCompositionVisual2,
}

fn create_output() -> WinResult<(ID3D11Device, IDXGISwapChain1)> {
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
                Width: WIDTH,
                Height: HEIGHT,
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
    Toggle,
    Seek(f64),
    Stop,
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
        publish: PublishState,
    ) -> Result<Self, String> {
        let (queue, receiver) = mpsc::channel();
        let thread = thread::Builder::new()
            .name("preview-mpv".into())
            .spawn(move || {
                if let Err(error) = playback(device, swap, &input, receiver, &publish) {
                    eprintln!("fixture-playback-error={error}");
                    publish(state(false, 0.0, 0.0, &error));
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

fn playback(
    device: ID3D11Device,
    swap: IDXGISwapChain1,
    input: &Path,
    commands: Receiver<Command>,
    publish: &PublishState,
) -> Result<(), String> {
    let dll = std::env::current_exe()
        .map_err(|error| error.to_string())?
        .with_file_name("libmpv-2.dll");
    let video = input.join("video.mp4");
    let audio = input.join("audio.m4a");
    let video = video.to_str().ok_or("Invalid video path")?;
    let audio = audio.to_str().ok_or("Invalid audio path")?;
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
    mpv.command(1, &["loadfile", video, "replace"])?;
    let mut first_frame = false;
    let mut audio_ready = false;
    let mut playing = false;
    let mut next_progress = Instant::now();
    loop {
        while let Ok(command) = commands.try_recv() {
            match command {
                Command::Stop => return Ok(()),
                Command::Toggle => {
                    if first_frame && audio_ready {
                        playing = !playing;
                        let pause = if playing { "no" } else { "yes" };
                        mpv.command(3, &["set", "pause", pause])?;
                        eprintln!("fixture-playing={playing}");
                    }
                }
                Command::Seek(position) => {
                    let start = mpv.number(c"time-pos");
                    let end = position.clamp(0.0, mpv.number(c"duration").max(0.0));
                    mpv.command(4, &["seek", &end.to_string(), "absolute+exact"])?;
                    eprintln!("fixture-seek from={} to={}", start * 1000.0, end * 1000.0);
                }
            }
            next_progress = Instant::now();
        }
        while let Some(event) = mpv.event() {
            let (id, error, userdata) = (event.id, event.error, event.userdata);
            match id {
                EVENT_FILE_LOADED => mpv.command(AUDIO_ADD, &["audio-add", audio, "select"])?,
                EVENT_COMMAND_REPLY => {
                    mpv.check(error, "mpv command")?;
                    if userdata == AUDIO_ADD {
                        audio_ready = true;
                        eprintln!("fixture-external-audio-added");
                        next_progress = Instant::now();
                    }
                }
                EVENT_PLAYBACK_RESTART => {
                    eprintln!("fixture-position-ms={}", mpv.number(c"time-pos") * 1000.0);
                    next_progress = Instant::now();
                }
                EVENT_END_FILE => mpv.check(error, "mpv end-file")?,
                _ => {}
            }
        }
        if wakeup.frame.swap(false, Ordering::AcqRel) && mpv.frame_pending() {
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
            if !first_frame {
                first_frame = true;
                eprintln!("fixture-first-frame paused={}", !playing);
                let decoder = mpv.string(c"hwdec-current").unwrap_or_default();
                eprintln!("fixture-video-decoder={decoder}");
                next_progress = Instant::now();
            }
        }
        if Instant::now() >= next_progress {
            let ready = first_frame && audio_ready;
            publish(state(
                playing,
                if ready { mpv.number(c"duration") } else { 0.0 },
                mpv.number(c"time-pos"),
                if ready {
                    "双轨样片已出画"
                } else {
                    "正在打开本地双轨样片…"
                },
            ));
            next_progress = Instant::now() + PROGRESS_INTERVAL;
        }
        // Timeout only refreshes the scrubber while playing. Native callbacks
        // wake rendering immediately and the paused worker sleeps indefinitely.
        if playing {
            thread::park_timeout(next_progress.saturating_duration_since(Instant::now()));
        } else if !first_frame || !audio_ready {
            thread::park_timeout(PROGRESS_INTERVAL);
        } else {
            thread::park();
        }
    }
}

fn state(playing: bool, duration: f64, position: f64, message: &str) -> Value {
    json!({ "playing": playing, "durationMs": duration * 1000.0, "positionMs": position * 1000.0, "message": message })
}
