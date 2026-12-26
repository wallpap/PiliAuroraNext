use std::{
    fmt::Write as _,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use md5::{Digest, Md5};
use qrcode::{Color, QrCode};
use serde::Deserialize;
use serde_json::{Value, json};
use zeroize::Zeroizing;

use super::{ACCOUNT_LIMIT, Credentials, Profile, Result, Runtime, same_credentials};

const PASSPORT: &str = "https://passport.bilibili.com";
const APP_KEY: &str = include_str!(concat!(env!("OUT_DIR"), "/app-key"));
const APP_SALT: &str = include_str!(concat!(env!("OUT_DIR"), "/app-signing-salt"));
const QR_LIFETIME: Duration = Duration::from_secs(180);
const EXPIRED: &str = "二维码已过期，请重新获取";

pub(super) struct Passport(ureq::Agent);

impl Default for Passport {
    fn default() -> Self {
        Self(
            ureq::Agent::config_builder()
                .timeout_global(Some(Duration::from_secs(10)))
                .max_redirects(0)
                .build()
                .into(),
        )
    }
}

pub(super) struct Login {
    pub id: u64,
    expires: Instant,
    previous: Option<Arc<Credentials>>,
    phase: Phase,
}

enum Phase {
    Starting,
    Pending(Arc<Zeroizing<String>>),
    Checking,
    Authorised(Arc<Credentials>),
}

#[derive(Deserialize)]
struct Reply {
    code: i32,
    data: Option<Value>,
}

#[derive(Deserialize)]
struct StartData {
    auth_code: String,
    url: String,
}

#[derive(Deserialize)]
struct LoginData {
    cookie_info: CookieInfo,
    token_info: Option<TokenInfo>,
}

#[derive(Deserialize)]
struct CookieInfo {
    cookies: Vec<Cookie>,
}

#[derive(Deserialize)]
struct Cookie {
    name: String,
    value: String,
}

#[derive(Deserialize)]
struct TokenInfo {
    access_token: Option<String>,
    refresh_token: Option<String>,
}

enum Poll {
    Waiting,
    Scanned,
    Expired,
    Authorised(Credentials),
}

impl Profile {
    pub(super) fn begin_login(&self, id: u64, uid: Option<&str>) -> Result<Value> {
        {
            let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
            if id <= state.last_login_id {
                return Err(EXPIRED.into());
            }
            let snapshot = self.load(&mut state)?;
            let previous = match uid {
                Some(uid) => Some(snapshot.accounts.get(uid).cloned().ok_or("找不到该账号")?),
                None => None,
            };
            state.last_login_id = id;
            state.login = Some(Login {
                id,
                expires: Instant::now() + QR_LIFETIME,
                previous,
                phase: Phase::Starting,
            });
        }
        let result = self.passport.start().and_then(|response| {
            if response.auth_code.is_empty() || response.auth_code.len() > 1024 {
                return Err("登录服务返回了无效的二维码".into());
            }
            let code = QrCode::new(response.url.as_bytes()).map_err(|_| "无法生成登录二维码")?;
            let width = code.width();
            let modules: String = code
                .into_colors()
                .into_iter()
                .map(|module| if module == Color::Dark { '1' } else { '0' })
                .collect();
            Ok((
                Arc::new(Zeroizing::new(response.auth_code)),
                json!({ "width": width, "modules": modules }),
            ))
        });
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let login = active_login(&mut state, id)?;
        match result {
            Ok((token, qr)) => {
                login.expires = Instant::now() + QR_LIFETIME;
                login.phase = Phase::Pending(token);
                Ok(qr)
            }
            Err(error) => {
                state.login = None;
                Err(error)
            }
        }
    }

    pub(super) fn poll_login(&self, id: u64) -> Result<Value> {
        let auth_code = {
            let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
            let login = active_login(&mut state, id)?;
            let Phase::Pending(code) = &login.phase else {
                return Err("登录状态已变更".into());
            };
            let code = code.clone();
            login.phase = Phase::Checking;
            code
        };
        let response = self.passport.poll(&auth_code);
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let login = active_login(&mut state, id)?;
        login.phase = Phase::Pending(auth_code);
        match response? {
            Poll::Waiting => Ok(json!("waiting")),
            Poll::Scanned => Ok(json!("scanned")),
            Poll::Expired => {
                state.login = None;
                Err(EXPIRED.into())
            }
            Poll::Authorised(account) => {
                if login
                    .previous
                    .as_ref()
                    .is_some_and(|old| old.uid() != account.uid())
                {
                    state.login = None;
                    return Err("请使用同一个账号扫码更新凭据".into());
                }
                login.phase = Phase::Authorised(Arc::new(account));
                login.expires = Instant::now() + QR_LIFETIME;
                Ok(json!("authorised"))
            }
        }
    }

    pub(super) fn complete_login(&self, state: &mut Runtime, id: u64) -> Result<Value> {
        let login = active_login(state, id)?;
        let Phase::Authorised(account) = &login.phase else {
            return Err("请先在手机上确认登录".into());
        };
        let account = account.clone();
        let previous = login.previous.clone();
        let current = state.snapshot.as_ref().expect("profile loaded");
        if let Some(previous) = previous.as_ref()
            && !same_credentials(current.accounts.get(account.uid()), Some(previous))
        {
            state.login = None;
            return Err("本机账号已变更，请重新扫码".into());
        }
        if !current.accounts.contains_key(account.uid()) && current.accounts.len() >= ACCOUNT_LIMIT
        {
            return Err("本机最多保存 64 个账号".into());
        }
        let mut next = current.clone();
        next.accounts.insert(account.uid().to_owned(), account);
        let committed = self.save(state, next)?;
        state.login = None;
        Ok(committed)
    }
}

fn active_login(state: &mut Runtime, id: u64) -> Result<&mut Login> {
    if state
        .login
        .as_ref()
        .is_some_and(|login| login.expires <= Instant::now())
    {
        state.login = None;
    }
    state
        .login
        .as_mut()
        .filter(|login| login.id == id)
        .ok_or_else(|| EXPIRED.into())
}

impl Passport {
    fn start(&self) -> Result<StartData> {
        let reply = self.post(
            "/x/passport-tv-login/qrcode/auth_code",
            [
                ("local_id", "0"),
                ("mobi_app", "android_hd"),
                ("platform", "android"),
            ],
        )?;
        if reply.code == 0 {
            return serde_json::from_value(reply.data.unwrap_or(Value::Null))
                .map_err(|_| "登录服务未返回二维码".into());
        }
        Err(format!("申请登录二维码失败（{}）", reply.code))
    }

    fn poll(&self, auth_code: &str) -> Result<Poll> {
        let reply = self.post(
            "/x/passport-tv-login/qrcode/poll",
            [("auth_code", auth_code), ("local_id", "0")],
        )?;
        let result = match reply.code {
            86039 => Poll::Waiting,
            86090 => Poll::Scanned,
            86038 => Poll::Expired,
            0 => {
                let data: LoginData = serde_json::from_value(reply.data.unwrap_or(Value::Null))
                    .map_err(|_| "登录服务未返回账号凭据")?;
                let cookies = data
                    .cookie_info
                    .cookies
                    .into_iter()
                    .map(|c| (c.name, c.value))
                    .collect::<std::collections::BTreeMap<_, _>>();
                let uid = cookies
                    .get("DedeUserID")
                    .cloned()
                    .ok_or("登录服务未返回 UID")?;
                if !cookies
                    .get("SESSDATA")
                    .is_some_and(|cookie| !cookie.is_empty())
                {
                    return Err("登录服务未返回会话凭据".into());
                }
                let (access, refresh) = data.token_info.map_or((None, None), |tokens| {
                    (tokens.access_token, tokens.refresh_token)
                });
                Poll::Authorised(Credentials::new(&uid, cookies, access, refresh)?)
            }
            code => return Err(format!("查询扫码状态失败（{code}）")),
        };
        Ok(result)
    }

    fn post<const N: usize>(&self, path: &str, parameters: [(&str, &str); N]) -> Result<Reply> {
        let query = signed_form(&parameters)?;
        let mut response = self
            .0
            .post(format!("{PASSPORT}{path}"))
            .header("content-type", "application/x-www-form-urlencoded")
            .header("app-key", "android_hd")
            .send(query.as_str())
            .map_err(|_| "无法连接登录服务，请重试")?;
        let bytes = Zeroizing::new(
            response
                .body_mut()
                .with_config()
                .limit(256 * 1024)
                .read_to_vec()
                .map_err(|_| "读取登录服务响应失败")?,
        );
        serde_json::from_slice(&bytes).map_err(|_| "登录服务响应格式无效".into())
    }
}

impl Credentials {
    // Public app reads also work for guests and imports with web cookies only.
    pub(crate) fn app_query<'a>(
        account: Option<&'a Self>,
        mut fields: Vec<(&'a str, &'a str)>,
    ) -> Result<Zeroizing<String>> {
        if let Some(key) = account.and_then(Self::app_access) {
            fields.push(("access_key", key));
        }
        signed_form(&fields)
    }

    pub(crate) fn app_access(&self) -> Option<&str> {
        self.access_key.as_deref().filter(|key| !key.is_empty())
    }

    pub(crate) fn app_form<'a>(
        &'a self,
        mut fields: Vec<(&'a str, &'a str)>,
    ) -> Result<Zeroizing<String>> {
        let key = self.app_access().ok_or("点踩需要重新登录主账号")?;
        fields.push(("access_key", key));
        signed_form(&fields)
    }
}

fn signed_form(fields: &[(&str, &str)]) -> Result<Zeroizing<String>> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "系统时间无效")?
        .as_secs()
        .to_string();
    let mut parameters = fields.to_vec();
    parameters.extend([("appkey", APP_KEY), ("ts", &timestamp)]);
    parameters.sort_unstable_by_key(|&(key, _)| key);
    let mut query = Zeroizing::new(String::new());
    for (key, value) in parameters {
        if !query.is_empty() {
            query.push('&');
        }
        query.push_str(key);
        query.push('=');
        for byte in value.bytes() {
            if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
                query.push(char::from(byte));
            } else {
                write!(query, "%{byte:02X}").expect("writing to a string");
            }
        }
    }
    let mut digest = Md5::new();
    digest.update(query.as_bytes());
    digest.update(APP_SALT.as_bytes());
    write!(query, "&sign={:x}", digest.finalize()).expect("writing to a string");
    Ok(query)
}
