#![windows_subsystem = "windows"]

mod fixture_player;
mod mpv;
mod profile_host;

use std::{
    cell::Cell,
    ffi::OsStr,
    rc::Rc,
    sync::{
        Arc, Mutex,
        mpsc::{TrySendError, sync_channel},
    },
    thread,
};

use nsh_platform_windows::{
    AppOptions, AppSource, Bundle, NativeComponent, run_app,
    windows::Win32::Graphics::Direct2D::{
        Common::{D2D_RECT_F, D2D1_COLOR_F},
        ID2D1DeviceContext,
    },
};
use preview_contract::vod::{Catalog, Query};
use serde_json::Value;

const APP_ID: &str = "com.wallpap.piliauroranext.nshpreview";
const BUNDLE: &[u8] = include_bytes!(env!("PILIAURORA_NSH_BUNDLE"));
const CAPABILITIES: &str = include_str!(env!("PILIAURORA_NSH_CAPABILITIES"));
const APP_CONFIGURATION: &str = include_str!(env!("PILIAURORA_NSH_APP_CONFIG"));

fn query_queue<T>(
    query: &Query,
    general: &std::sync::mpsc::SyncSender<T>,
    playback: &std::sync::mpsc::SyncSender<T>,
) -> std::sync::mpsc::SyncSender<T> {
    match query {
        Query::Media { .. }
        | Query::EpisodeMedia { .. }
        | Query::LiveMedia { .. }
        | Query::OfflineMedia { .. } => playback.clone(),
        _ => general.clone(),
    }
}

#[test]
fn media_is_admitted_when_general_requests_are_full() {
    let (general, _requests) = sync_channel(1);
    let (playback, media) = sync_channel(1);
    general.try_send(1).unwrap();
    let query = Query::OfflineMedia { id: "sample".into() };
    query_queue(&query, &general, &playback).try_send(2).unwrap();
    assert_eq!(media.try_recv().unwrap(), 2);
}

fn main() -> std::process::ExitCode {
    let mut arguments = std::env::args_os().skip(1);
    let mut background = false;
    let mut fixture = None;
    let mut start_video = None;
    let mut output_size = None;
    let mut muted = false;
    while let Some(argument) = arguments.next() {
        if argument == "--smoke" {
            background = true;
        } else if argument == "--mute" {
            muted = true;
        } else if argument == "--fixture" {
            let Some(path) = arguments.next() else {
                eprintln!("--fixture expects a directory containing video.mp4 and audio.m4a");
                return std::process::ExitCode::FAILURE;
            };
            match std::path::absolute(path) {
                Ok(path) => fixture = Some(path),
                Err(error) => {
                    eprintln!("Invalid fixture directory: {error}");
                    return std::process::ExitCode::FAILURE;
                }
            }
        } else if argument == "--open" {
            start_video = arguments.next().and_then(|value| value.into_string().ok());
            if start_video.is_none() {
                eprintln!(
                    "--open expects a Bilibili video, season, live room or article link or ID"
                );
                return std::process::ExitCode::FAILURE;
            }
        } else if argument == "--fixture-output" {
            output_size = match arguments.next().as_deref().and_then(OsStr::to_str) {
                Some("720p") => Some(fixture_player::OutputSize::HD),
                Some("1440p") => Some(fixture_player::OutputSize::QHD),
                Some("2160p") => Some(fixture_player::OutputSize::UHD),
                _ => {
                    eprintln!("--fixture-output expects 720p, 1440p, or 2160p");
                    return std::process::ExitCode::FAILURE;
                }
            };
        }
    }
    if fixture.is_none() && output_size.is_some() {
        eprintln!("--fixture-output requires --fixture");
        return std::process::ExitCode::FAILURE;
    }
    let output_size = output_size.unwrap_or(fixture_player::OutputSize::HD);
    let options = AppOptions {
        app_id: APP_ID.to_owned(),
        title: "PiliAurora NSH".to_owned(),
        background,
        ..AppOptions::default()
    };
    options.host.handle("preview.contract", |call| {
        let version = call
            .data()
            .as_u64()
            .and_then(|version| u32::try_from(version).ok())
            .and_then(preview_contract::negotiate_version);
        match version {
            Some(version) => call.resolve(Value::from(version)),
            None => call.reject("Unsupported preview protocol version"),
        }
    });
    options.host.handle("preview.ready", |call| {
        if let Some(version) = call.data().as_u64() {
            eprintln!("tsx-rust-ready={version}");
        }
    });
    options.components.register(
        "piliaurora.preview-surface",
        Rc::new(|_| Box::<PreviewSurface>::default()),
    );
    let mut parameters = serde_json::Map::new();
    let input = if let Some(directory) = fixture {
        let alternate = directory.join("alternate");
        let has_alternate =
            alternate.join("video.mp4").is_file() && alternate.join("audio.m4a").is_file();
        parameters.insert("fixturePlayer".to_owned(), Value::Bool(true));
        parameters.insert("fixtureAlternate".to_owned(), Value::Bool(has_alternate));
        Some(fixture_player::Input::Fixture {
            directory,
            has_alternate,
        })
    } else if background {
        parameters.insert("smoke".to_owned(), Value::Bool(true));
        None
    } else {
        if let Some(start_video) = start_video {
            parameters.insert("startVideo".to_owned(), Value::String(start_video));
        }
        let downloads = Arc::new(preview_contract::downloads::Library::default());
        let profile = profile_host::install(&options, downloads.clone()).ok();
        let download_folder = profile_host::data_directory().map(|path| path.join("downloads"));
        let catalog = Arc::new(Catalog::with_profile(profile, downloads, download_folder));
        // A details page can request the owner, actions and related items together.
        // Keep playback independent of those reads even on a slow connection.
        let (general, requests) = sync_channel(16);
        let (playback, media) = sync_channel(4);
        options.host.handle("vod.query", move |mut call| {
            let Ok(query) = serde_json::from_value::<Query>(call.take_data()) else {
                return call.reject("视频请求格式无效");
            };
            let queue = query_queue(&query, &general, &playback);
            match queue.try_send((query, call)) {
                Ok(()) => {}
                Err(TrySendError::Full((_, call))) => call.reject("视频请求较多，请重试"),
                Err(TrySendError::Disconnected((_, call))) => call.reject("视频服务已停止"),
            }
        });
        for (name, workers, receiver) in [("vod-query", 3, requests), ("vod-media", 2, media)] {
            let receiver = Arc::new(Mutex::new(receiver));
            for _ in 0..workers {
                let queue = receiver.clone();
                let catalog = catalog.clone();
                thread::Builder::new()
                    .name(name.into())
                    .spawn(move || loop {
                        let task = queue.lock().unwrap().recv();
                        let Ok((query, call)) = task else { break };
                        call.reply(catalog.query(query));
                    })
                    .expect("start VOD worker");
            }
        }
        Some(fixture_player::Input::Vod { catalog, muted })
    };
    options.host.set_params(parameters);
    if let Some(input) = input {
        let host = options.host.clone();
        let publish: fixture_player::PublishState = Arc::new(move |state| {
            let event = if state.get("request").is_some() {
                "preview.player-info"
            } else {
                "preview.player-state"
            };
            let _ = host.send(event, state);
        });
        options.components.register(
            "piliaurora.fixture-player",
            Rc::new(move |_| {
                Box::new(fixture_player::FixtureSurface::new(
                    input.clone(),
                    output_size,
                    publish.clone(),
                ))
            }),
        );
    }

    // SAFETY: the pinned CLI produces this bytecode at build time; it is
    // embedded in the executable and cannot be replaced at runtime.
    let configuration: Value =
        serde_json::from_str(APP_CONFIGURATION).expect("app metadata emitted by the NSH compiler");
    let application = configuration.get("application").map(Value::to_string);
    let bundle = unsafe { Bundle::bytecode(BUNDLE.to_vec()) }
        .with_app_id(Some(APP_ID))
        .with_application(application.as_deref())
        .with_capabilities_json(Some(CAPABILITIES))
        .expect("capabilities emitted by the NSH compiler");
    nsh_platform_windows::set_ui_sets(vec![nsh_base::registry_of([
        nsh_base::parts::core as nsh_base::parts::Part,
        nsh_base::parts::overlays,
        nsh_base::parts::pickers,
        nsh_base::parts::text_view,
    ])]);
    run_app(AppSource::Bundle(bundle), options)
}

#[derive(Default)]
struct PreviewSurface {
    drawn: Cell<bool>,
}

impl NativeComponent for PreviewSurface {
    fn set_prop(&mut self, _name: &str, _value: Option<&Value>) {}

    fn draw(&self, device: &ID2D1DeviceContext, (width, height): (f32, f32)) {
        if width <= 0.0 || height <= 0.0 {
            return;
        }
        let color = D2D1_COLOR_F {
            r: 0.07,
            g: 0.43,
            b: 0.53,
            a: 1.0,
        };
        let bounds = D2D_RECT_F {
            left: 0.0,
            top: 0.0,
            right: width,
            bottom: height,
        };
        // SAFETY: NSH supplies the Direct2D context during its active draw.
        unsafe {
            if let Ok(brush) = device.CreateSolidColorBrush(&color, None) {
                device.FillRectangle(&bounds, &brush);
                if !self.drawn.replace(true) {
                    eprintln!("native-view-drawn");
                }
            }
        }
    }
}
