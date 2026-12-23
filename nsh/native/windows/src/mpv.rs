use std::{
    ffi::{CStr, CString, c_char, c_void},
    path::Path,
    ptr::{self, NonNull},
};

use libloading::Library;

// libmpv client and render ABI at commit 46787be25.
const FORMAT_STRING: i32 = 1;
const FORMAT_FLAG: i32 = 3;
const FORMAT_DOUBLE: i32 = 5;
const PARAM_API_TYPE: i32 = 1;
const PARAM_NEXT_FRAME_INFO: i32 = 11;
const PARAM_BLOCK_FOR_TARGET_TIME: i32 = 12;
const PARAM_D3D11_INIT: i32 = 21;
const PARAM_D3D11_FBO: i32 = 22;
pub(crate) const EVENT_COMMAND_REPLY: i32 = 5;
pub(crate) const EVENT_START_FILE: i32 = 6;
pub(crate) const EVENT_END_FILE: i32 = 7;
pub(crate) const EVENT_FILE_LOADED: i32 = 8;
pub(crate) const EVENT_PLAYBACK_RESTART: i32 = 21;

#[repr(C)]
struct RenderParam {
    kind: i32,
    data: *mut c_void,
}

impl RenderParam {
    fn argument<T>(kind: i32, argument: &mut T) -> Self {
        Self {
            kind,
            data: ptr::from_mut(argument).cast(),
        }
    }

    const END: Self = Self {
        kind: 0,
        data: ptr::null_mut(),
    };
}

#[repr(C)]
struct RawEvent {
    id: i32,
    error: i32,
    userdata: u64,
    data: *const c_void,
}

#[repr(C)]
struct EndFile {
    reason: i32,
    error: i32,
    entry_id: i64,
}

pub(crate) struct Event {
    pub id: i32,
    pub error: i32,
    pub userdata: u64,
    pub entry_id: Option<i64>,
}

#[derive(Default)]
#[repr(C)]
struct RenderFrameInfo {
    flags: u64,
    target_time: i64,
}

type Handle = *mut c_void;
type Callback = Option<unsafe extern "C" fn(Handle)>;

macro_rules! api {
    ($($name:ident: $signature:ty),+ $(,)?) => {
        struct Api {
            $($name: $signature,)+
            _library: Library,
        }

        impl Api {
            fn load(path: &Path) -> Result<Self, String> {
                // SAFETY: the build driver stages the pinned libmpv DLL next
                // to the exe. Each signature is from that revision's headers.
                unsafe {
                    let library = Library::new(path).map_err(|error| error.to_string())?;
                    Ok(Self {
                        $($name: *library.get(concat!("mpv_", stringify!($name)).as_bytes())
                            .map_err(|error| error.to_string())?,)+
                        _library: library,
                    })
                }
            }
        }
    };
}

api! {
    create: unsafe extern "C" fn() -> Handle,
    initialize: unsafe extern "C" fn(Handle) -> i32,
    terminate_destroy: unsafe extern "C" fn(Handle),
    set_option_string: unsafe extern "C" fn(Handle, *const c_char, *const c_char) -> i32,
    command_async: unsafe extern "C" fn(Handle, u64, *const *const c_char) -> i32,
    get_property: unsafe extern "C" fn(Handle, *const c_char, i32, Handle) -> i32,
    wait_event: unsafe extern "C" fn(Handle, f64) -> *const RawEvent,
    set_wakeup_callback: unsafe extern "C" fn(Handle, Callback, Handle),
    render_context_create: unsafe extern "C" fn(*mut Handle, Handle, *mut RenderParam) -> i32,
    render_context_set_update_callback: unsafe extern "C" fn(Handle, Callback, Handle),
    render_context_update: unsafe extern "C" fn(Handle) -> u64,
    render_context_get_info: unsafe extern "C" fn(Handle, RenderParam) -> i32,
    render_context_render: unsafe extern "C" fn(Handle, *mut RenderParam) -> i32,
    render_context_free: unsafe extern "C" fn(Handle),
    error_string: unsafe extern "C" fn(i32) -> *const c_char,
    free: unsafe extern "C" fn(Handle),
}

pub(crate) struct Mpv {
    api: Api,
    client: NonNull<c_void>,
    render: Option<NonNull<c_void>>,
}

impl Mpv {
    pub fn open(path: &Path, device: Handle, muted: bool) -> Result<Self, String> {
        let api = Api::load(path)?;
        // SAFETY: creating a new client has no preconditions.
        let client = NonNull::new(unsafe { (api.create)() }).ok_or("mpv_create failed")?;
        let mut mpv = Self {
            api,
            client,
            render: None,
        };
        // SAFETY: calls belong to the owning worker. Client and device remain
        // live through the render context's destruction.
        unsafe {
            for (name, value) in [
                (c"config", c"no"),
                (c"vo", c"libmpv"),
                (c"hwdec", c"d3d11va"),
                (c"pause", c"yes"),
                (c"mute", if muted { c"yes" } else { c"no" }),
                (c"keep-open", c"yes"),
            ] {
                let code =
                    (mpv.api.set_option_string)(client.as_ptr(), name.as_ptr(), value.as_ptr());
                mpv.check(code, &name.to_string_lossy())?;
            }
            mpv.check((mpv.api.initialize)(client.as_ptr()), "mpv_initialize")?;

            let mut render = ptr::null_mut();
            let mut device = device;
            let mut parameters = [
                RenderParam {
                    kind: PARAM_API_TYPE,
                    data: c"d3d11".as_ptr().cast_mut().cast(),
                },
                RenderParam::argument(PARAM_D3D11_INIT, &mut device),
                RenderParam::END,
            ];
            mpv.check(
                (mpv.api.render_context_create)(
                    &mut render,
                    client.as_ptr(),
                    parameters.as_mut_ptr(),
                ),
                "mpv_render_context_create",
            )?;
            mpv.render = NonNull::new(render);
        }
        Ok(mpv)
    }

    pub fn callbacks(&self, on_event: Callback, on_frame: Callback, context: Handle) {
        // SAFETY: context is retained by the same worker until after Mpv drops.
        unsafe {
            (self.api.set_wakeup_callback)(self.client.as_ptr(), on_event, context);
            (self.api.render_context_set_update_callback)(self.render_ptr(), on_frame, context);
        }
    }

    pub fn command(&self, id: u64, args: &[&str]) -> Result<(), String> {
        let strings: Vec<_> = args
            .iter()
            .map(|arg| CString::new(*arg))
            .collect::<Result<_, _>>()
            .map_err(|error| error.to_string())?;
        let mut pointers: Vec<_> = strings.iter().map(|arg| arg.as_ptr()).collect();
        pointers.push(ptr::null());
        // SAFETY: libmpv copies the null-terminated array during the call.
        self.check(
            unsafe { (self.api.command_async)(self.client.as_ptr(), id, pointers.as_ptr()) },
            args[0],
        )
    }

    pub fn event(&mut self) -> Option<Event> {
        // SAFETY: libmpv retains each event and its payload until the next wait.
        let event = unsafe { &*(self.api.wait_event)(self.client.as_ptr(), 0.0) };
        if event.id == 0 {
            return None;
        }
        let (entry_id, error) = if event.data.is_null() {
            (None, event.error)
        } else {
            match event.id {
                // SAFETY: mpv_event_start_file contains one int64_t.
                EVENT_START_FILE => (Some(unsafe { *event.data.cast::<i64>() }), event.error),
                EVENT_END_FILE => {
                    // SAFETY: EndFile matches the prefix of mpv_event_end_file.
                    let end = unsafe { &*event.data.cast::<EndFile>() };
                    (Some(end.entry_id), end.error)
                }
                _ => (None, event.error),
            }
        };
        Some(Event {
            id: event.id,
            error,
            userdata: event.userdata,
            entry_id,
        })
    }

    pub fn flag(&self, property: &CStr) -> bool {
        let mut value = 0_i32;
        // SAFETY: MPV_FORMAT_FLAG writes a C int into the provided slot.
        let result = unsafe {
            (self.api.get_property)(
                self.client.as_ptr(),
                property.as_ptr(),
                FORMAT_FLAG,
                ptr::from_mut(&mut value).cast(),
            )
        };
        result >= 0 && value != 0
    }

    pub fn number(&self, property: &CStr) -> f64 {
        self.try_number(property).unwrap_or_default()
    }

    pub fn try_number(&self, property: &CStr) -> Option<f64> {
        let mut value = 0.0;
        // SAFETY: double matches the requested format; the output lives for the call.
        let result = unsafe {
            (self.api.get_property)(
                self.client.as_ptr(),
                property.as_ptr(),
                FORMAT_DOUBLE,
                ptr::from_mut(&mut value).cast(),
            )
        };
        (result >= 0 && f64::is_finite(value)).then_some(value)
    }

    pub fn string(&self, property: &CStr) -> Option<String> {
        let mut value = ptr::null_mut::<c_char>();
        // SAFETY: successful FORMAT_STRING returns an owned C string.
        unsafe {
            let result = (self.api.get_property)(
                self.client.as_ptr(),
                property.as_ptr(),
                FORMAT_STRING,
                ptr::from_mut(&mut value).cast(),
            );
            if result < 0 || value.is_null() {
                return None;
            }
            let string = CStr::from_ptr(value).to_string_lossy().into_owned();
            (self.api.free)(value.cast());
            Some(string)
        }
    }

    pub fn frame_pending(&self) -> bool {
        // SAFETY: the worker owns all render calls.
        unsafe { (self.api.render_context_update)(self.render_ptr()) & 1 != 0 }
    }

    pub fn next_frame_is_new(&self) -> Result<bool, String> {
        const PRESENT: u64 = 1;
        const REDRAW_OR_REPEAT: u64 = (1 << 1) | (1 << 2);
        let mut info = RenderFrameInfo::default();
        // SAFETY: the frame info output lives for the duration of the call.
        let result = unsafe {
            (self.api.render_context_get_info)(
                self.render_ptr(),
                RenderParam::argument(PARAM_NEXT_FRAME_INFO, &mut info),
            )
        };
        self.check(result, "mpv_render_context_get_info")?;
        Ok(info.flags & (PRESENT | REDRAW_OR_REPEAT) == PRESENT)
    }

    pub fn render(&self, texture: Handle) -> Result<(), String> {
        let mut texture = texture;
        let mut nonblocking = 0_i32;
        let mut parameters = [
            RenderParam::argument(PARAM_D3D11_FBO, &mut texture),
            RenderParam::argument(PARAM_BLOCK_FOR_TARGET_TIME, &mut nonblocking),
            RenderParam::END,
        ];
        // SAFETY: texture belongs to the render context's device and is
        // retained by the worker for the duration of this synchronous call.
        let code =
            unsafe { (self.api.render_context_render)(self.render_ptr(), parameters.as_mut_ptr()) };
        self.check(code, "mpv_render_context_render")
    }

    fn render_ptr(&self) -> Handle {
        self.render.expect("initialized render context").as_ptr()
    }

    pub fn check(&self, code: i32, operation: &str) -> Result<(), String> {
        if code >= 0 {
            return Ok(());
        }
        // SAFETY: libmpv returns a static C string for any status code.
        let cause = unsafe { CStr::from_ptr((self.api.error_string)(code)) };
        Err(format!("{operation}: {}", cause.to_string_lossy()))
    }
}

impl Drop for Mpv {
    fn drop(&mut self) {
        // SAFETY: teardown runs on the same thread as initialization before
        // releasing the DLL, callback context, or the borrowed graphics device.
        unsafe {
            (self.api.set_wakeup_callback)(self.client.as_ptr(), None, ptr::null_mut());
            if let Some(render) = self.render {
                (self.api.render_context_set_update_callback)(
                    render.as_ptr(),
                    None,
                    ptr::null_mut(),
                );
                (self.api.render_context_free)(render.as_ptr());
            }
            (self.api.terminate_destroy)(self.client.as_ptr());
        }
    }
}
