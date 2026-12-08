#![windows_subsystem = "windows"]

mod fixture_player;
mod mpv;

use std::{cell::Cell, ffi::OsStr, path::PathBuf, rc::Rc, sync::Arc};

use nsh_platform_windows::{
    AppOptions, AppSource, Bundle, NativeComponent, run_app,
    windows::Win32::Graphics::Direct2D::{
        Common::{D2D_RECT_F, D2D1_COLOR_F},
        ID2D1DeviceContext,
    },
};
use serde_json::Value;

const APP_ID: &str = "com.wallpap.piliauroranext.nshpreview";
const BUNDLE: &[u8] = include_bytes!(env!("PILIAURORA_NSH_BUNDLE"));
const CAPABILITIES: &str = include_str!(env!("PILIAURORA_NSH_CAPABILITIES"));
const APP_CONFIGURATION: &str = include_str!(env!("PILIAURORA_NSH_APP_CONFIG"));

fn main() -> std::process::ExitCode {
    let mut arguments = std::env::args_os().skip(1);
    let mut background = false;
    let mut fixture = None;
    let mut output_size = None;
    while let Some(argument) = arguments.next() {
        if argument == "--smoke" {
            background = true;
        } else if argument == "--fixture" {
            let Some(path) = arguments.next() else {
                eprintln!("--fixture expects a directory containing video.mp4 and audio.m4a");
                return std::process::ExitCode::FAILURE;
            };
            fixture = Some(PathBuf::from(path));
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
        title: "PiliAurora NSH Preview".to_owned(),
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
    if let Some(input) = fixture {
        let alternate = input.join("alternate");
        let has_alternate =
            alternate.join("video.mp4").is_file() && alternate.join("audio.m4a").is_file();
        options.host.set_params(serde_json::Map::from_iter([
            ("fixturePlayer".to_owned(), Value::Bool(true)),
            ("fixtureAlternate".to_owned(), Value::Bool(has_alternate)),
        ]));
        let host = options.host.clone();
        let publish: fixture_player::PublishState = Arc::new(move |state| {
            let _ = host.send("preview.player-state", state);
        });
        options.components.register(
            "piliaurora.fixture-player",
            Rc::new(move |_| {
                Box::new(fixture_player::FixtureSurface::new(
                    input.clone(),
                    has_alternate,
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
