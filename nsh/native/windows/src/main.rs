#![windows_subsystem = "windows"]

use std::{cell::Cell, rc::Rc};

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
    let background = std::env::args_os().any(|argument| argument == "--smoke");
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
