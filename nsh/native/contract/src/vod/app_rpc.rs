use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use ureq::http::HeaderValue;
use zeroize::{Zeroize, Zeroizing};

// Match the Flutter app's GrpcHeaders. The app gateway accepts one uncompressed
// protobuf frame over HTTP and returns the RPC status in the response headers.
const APP_AGENT: &str = "Mozilla/5.0 BiliDroid/2.0.1 (bbcallen@gmail.com) os/android model/android_hd mobi_app/android_hd build/2001100 channel/master innerVer/2001100 osVer/15 network/2";
const BUILD: i32 = 2_001_100;

#[derive(Message)]
struct Device {
    #[prost(int32, tag = "1")]
    app_id: i32,
    #[prost(int32, tag = "2")]
    build: i32,
    #[prost(string, tag = "4")]
    mobi_app: String,
    #[prost(string, tag = "5")]
    platform: String,
    #[prost(string, tag = "7")]
    channel: String,
    #[prost(string, tag = "13")]
    version_name: String,
}

#[derive(Message)]
#[prost(skip_debug)]
struct Metadata {
    #[prost(string, tag = "1")]
    access_key: String,
    #[prost(string, tag = "2")]
    mobi_app: String,
    #[prost(string, tag = "3")]
    device: String,
    #[prost(int32, tag = "4")]
    build: i32,
    #[prost(string, tag = "5")]
    channel: String,
    #[prost(string, tag = "7")]
    platform: String,
}

fn sensitive(value: Zeroizing<String>) -> Result<HeaderValue> {
    let mut header = HeaderValue::from_bytes(value.as_bytes()).map_err(|_| "主账号凭据无效")?;
    header.set_sensitive(true);
    Ok(header)
}

impl Catalog {
    pub(super) fn app_read<Reply: Message + Default>(
        &self,
        path: &'static str,
        query: &impl Message,
        session: &Option<RoleAccount>,
    ) -> Result<Reply> {
        let device = Device {
            app_id: 5,
            build: BUILD,
            mobi_app: "android_hd".into(),
            platform: "android".into(),
            channel: "master".into(),
            version_name: "2.0.1".into(),
        };
        let key = credentials(session).and_then(Credentials::app_access);
        let mut metadata = Metadata {
            access_key: key.unwrap_or_default().into(),
            mobi_app: device.mobi_app.clone(),
            device: device.platform.clone(),
            build: BUILD,
            channel: device.channel.clone(),
            platform: device.platform.clone(),
        };
        let encoded = Zeroizing::new(metadata.encode_to_vec());
        metadata.access_key.zeroize();
        let mut request = self
            .agent
            .post(format!("{}{path}", self.app_origin))
            .header("content-type", "application/grpc")
            .header("user-agent", APP_AGENT)
            .header("grpc-accept-encoding", "identity")
            .header("x-bili-device-bin", STANDARD.encode(device.encode_to_vec()))
            .header(
                "x-bili-metadata-bin",
                sensitive(Zeroizing::new(STANDARD.encode(&*encoded)))?,
            );
        if let Some(key) = key {
            request = request.header(
                "authorization",
                sensitive(Zeroizing::new(format!("identify_v1 {key}")))?,
            );
        }
        let length = u32::try_from(query.encoded_len()).map_err(|_| "请求内容过长")?;
        let mut frame = Vec::with_capacity(5 + length as usize);
        frame.push(0);
        frame.extend_from_slice(&length.to_be_bytes());
        query.encode(&mut frame).map_err(|_| "无法编码请求")?;
        let revision = role_revision(session);
        self.check_role(Role::Main, revision)?;
        let result = request
            .send(frame.as_slice())
            .map_err(request_error)
            .and_then(|mut response| {
                let status = response
                    .headers()
                    .get("grpc-status")
                    .and_then(|value| value.to_str().ok())
                    .and_then(|text| text.parse::<i32>().ok());
                match status {
                    Some(0) if response.status() == 200 => {}
                    Some(-101 | 16) => return Err("请先登录主账号".into()),
                    Some(code) => return Err(format!("读取失败（gRPC {code}）")),
                    None => return Err("服务端未返回请求状态".into()),
                }
                response
                    .body_mut()
                    .with_config()
                    .limit(RESPONSE_LIMIT)
                    .read_to_vec()
                    .map_err(|_| "读取服务响应失败".into())
            });
        self.check_role(Role::Main, revision)?;
        decode(&result?)
    }
}

fn decode<Reply: Message + Default>(frame: &[u8]) -> Result<Reply> {
    let [0, a, b, c, d, body @ ..] = frame else {
        return Err("服务响应帧头无效".into());
    };
    let size = u32::from_be_bytes([*a, *b, *c, *d]) as usize;
    if size != body.len() {
        return Err("服务响应帧长度无效".into());
    }
    Reply::decode(body).map_err(|_| "无法解析服务响应".into())
}

#[cfg(test)]
pub(super) fn serve_read(
    listener: &std::net::TcpListener,
    path: &str,
    signed_in: bool,
    reply: &impl Message,
    before_reply: impl FnOnce(),
) -> Vec<u8> {
    use std::io::{BufRead, BufReader, Read, Write};
    let (mut stream, _) = listener.accept().unwrap();
    let mut reader = BufReader::new(&stream);
    let mut lines = reader.by_ref().lines();
    assert_eq!(
        lines.next().unwrap().unwrap(),
        format!("POST {path} HTTP/1.1")
    );
    let headers: BTreeMap<_, _> = lines
        .map(|line| line.unwrap())
        .take_while(|line| !line.is_empty())
        .map(|line| {
            let (key, value) = line.split_once(": ").unwrap();
            (key.to_lowercase(), value.to_owned())
        })
        .collect();
    assert_eq!(headers["content-type"], "application/grpc");
    assert_eq!(headers["grpc-accept-encoding"], "identity");
    assert!(!headers.contains_key("cookie"));
    let metadata = STANDARD.decode(&headers["x-bili-metadata-bin"]).unwrap();
    let account = Metadata::decode(metadata.as_slice()).unwrap();
    if signed_in {
        assert_eq!(headers["authorization"], "identify_v1 sample-app");
        assert_eq!(account.access_key, "sample-app");
    } else {
        assert!(!headers.contains_key("authorization"));
        assert!(account.access_key.is_empty());
    }
    let mut bytes = vec![0; headers["content-length"].parse().unwrap()];
    reader.read_exact(&mut bytes).unwrap();
    assert_eq!(bytes[0], 0);
    assert_eq!(
        u32::from_be_bytes(bytes[1..5].try_into().unwrap()) as usize,
        bytes.len() - 5
    );
    before_reply();
    let payload = reply.encode_to_vec();
    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/grpc\r\ngrpc-status: 0\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", payload.len()+5).unwrap();
    stream.write_all(&[0]).unwrap();
    stream
        .write_all(&(payload.len() as u32).to_be_bytes())
        .unwrap();
    stream.write_all(&payload).unwrap();
    bytes.split_off(5)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_one_complete_identity_frame_including_an_empty_search_result() {
        assert!(decode::<Device>(&[0; 5]).is_ok());
        for frame in [
            &[0, 0, 0, 0][..],
            &[1, 0, 0, 0, 0],
            &[0, 0, 0, 0, 1],
            &[0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            &[0, 0, 0, 0, 1, 255],
        ] {
            assert!(decode::<Device>(frame).is_err());
        }
    }
}
