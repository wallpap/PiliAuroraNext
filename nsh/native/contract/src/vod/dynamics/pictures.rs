use base64::{Engine as _, engine::general_purpose::STANDARD};

use super::*;

const MAX_BYTES: usize = 4 * 1024 * 1024;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PicturePurpose {
    #[default]
    Dynamic,
    Vote,
}

impl PicturePurpose {
    fn business(&self) -> &'static str {
        match self {
            Self::Dynamic => "new_dyn",
            Self::Vote => "vote",
        }
    }
}

#[derive(Deserialize, Serialize)]
pub struct Picture {
    #[serde(alias = "image_url")]
    img_src: String,
    #[serde(alias = "image_width")]
    img_width: u32,
    #[serde(alias = "image_height")]
    img_height: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    img_size: Option<f64>,
}

impl Picture {
    pub(super) fn valid(&self) -> bool {
        self.img_width > 0
            && self.img_height > 0
            && self
                .img_size
                .is_none_or(|size| size.is_finite() && size >= 0.0)
            && valid_image_url(&self.img_src)
    }
}

pub(super) fn valid_image_url(src: &str) -> bool {
    src.len() <= 2048
        && Url::parse(src).is_ok_and(|url| {
            matches!(url.scheme(), "http" | "https")
                && url
                    .host_str()
                    .is_some_and(|host| host.ends_with(".hdslb.com"))
                && url.username().is_empty()
                && url.password().is_none()
                && url.port().is_none()
                && url.path().starts_with("/bfs/")
        })
}

impl Catalog {
    pub(in crate::vod) fn upload_dynamic_picture(
        &self,
        data: &str,
        purpose: PicturePurpose,
        revision: u32,
    ) -> Result<Picture> {
        let account = self.dynamics_account(revision)?;
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let _write = self
            .dynamic_publish_write
            .try_lock()
            .map_err(|_| "正在提交动态，请稍候")?;
        if data.len() > MAX_BYTES.div_ceil(3) * 4 {
            return Err("单张图片不能超过 4 MiB".into());
        }
        let bytes = STANDARD.decode(data).map_err(|_| "图片数据无效")?;
        let mut random = [0; 16];
        SystemRandom::new()
            .fill(&mut random)
            .map_err(|_| "无法准备图片上传")?;
        let boundary = format!("----PiliAurora{:032x}", u128::from_ne_bytes(random));
        let body = multipart(&bytes, &boundary, csrf, purpose)?;
        self.check_role(Role::Main, Some(revision))?;
        let result = decode_mutation(
            self.agent
                .post(format!("{}/x/dynamic/feed/draw/upload_bfs", self.origin))
                .config()
                .timeout_global(Some(Duration::from_secs(45)))
                .build()
                .header("user-agent", USER_AGENT)
                .header("referer", DYNAMICS_REFERER)
                .header("origin", "https://t.bilibili.com")
                .header("cookie", account.cookie_header().as_str())
                .header(
                    "content-type",
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .send(body.as_slice()),
        );
        self.check_role(Role::Main, Some(revision))?;
        let picture: Picture = serde_json::from_value(result?).map_err(|_| "图片上传回执不完整")?;
        if !picture.valid() {
            return Err("图片上传回执无效".into());
        }
        Ok(picture)
    }
}

fn multipart(bytes: &[u8], boundary: &str, csrf: &str, purpose: PicturePurpose) -> Result<Vec<u8>> {
    if bytes.len() > MAX_BYTES {
        return Err("单张图片不能超过 4 MiB".into());
    }
    let kind = if bytes.starts_with(b"\xff\xd8\xff") {
        "jpeg"
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "gif"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        return Err("请选择 JPEG、PNG、GIF 或 WebP 图片".into());
    };
    let mut header = String::new();
    for (field, value) in [
        ("category", "daily"),
        ("biz", purpose.business()),
        ("csrf", csrf),
    ] {
        write!(
            &mut header,
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"\r\n\r\n{value}\r\n"
        )
        .unwrap();
    }
    write!(&mut header, "--{boundary}\r\nContent-Disposition: form-data; name=\"file_up\"; filename=\"picture.{kind}\"\r\nContent-Type: image/{kind}\r\n\r\n").unwrap();
    let mut body = header.into_bytes();
    body.reserve(bytes.len() + boundary.len() + 8);
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_dynamic_upload_fields_and_rejects_non_images() {
        let bytes = b"\x89PNG\r\n\x1a\nsample";
        let body = multipart(bytes, "boundary", "sample", PicturePurpose::Dynamic).unwrap();
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"biz\"\r\n\r\nnew_dyn"));
        assert!(text.contains("name=\"file_up\"; filename=\"picture.png\""));
        assert!(text.ends_with("sample\r\n--boundary--\r\n"));
        let body = multipart(bytes, "boundary", "sample", PicturePurpose::Vote).unwrap();
        assert!(String::from_utf8_lossy(&body).contains("name=\"biz\"\r\n\r\nvote"));
        assert!(multipart(b"other", "boundary", "sample", PicturePurpose::Vote).is_err());
    }

    #[test]
    fn projects_upload_receipts_into_an_image_post() {
        let mut picture: Picture = serde_json::from_value(json!({
            "image_url":"https://i0.hdslb.com/bfs/new_dyn/photo.jpg",
            "image_width":640, "image_height":360, "img_size":100.5
        }))
        .unwrap();
        assert!(picture.valid());
        let payload = publish_payload(
            mentions::contents("", &[], None).unwrap(),
            None,
            "1_1700000000_1000",
            std::slice::from_ref(&picture),
        );
        assert_eq!(payload["dyn_req"]["scene"], 2);
        assert_eq!(
            payload["dyn_req"]["pics"][0],
            json!({
                "img_src": picture.img_src, "img_width":640, "img_height":360, "img_size":100.5
            })
        );
        picture.img_src = "https://i0.hdslb.com.example.org/bfs/new_dyn/photo.jpg".into();
        assert!(!picture.valid());
    }
}
