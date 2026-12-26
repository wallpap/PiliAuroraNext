use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
};

// Replay one request made with the synthetic main account from sample_profile().
pub(super) fn serve(
    listener: &TcpListener,
    response: &str,
    before_reply: impl FnOnce(),
) -> (String, String) {
    serve_for(listener, "sample-a", response, before_reply)
}

pub(super) fn serve_for(
    listener: &TcpListener,
    sample: &str,
    response: &str,
    before_reply: impl FnOnce(),
) -> (String, String) {
    serve_from(listener, sample, None, response, before_reply)
}

pub(super) fn serve_from(
    listener: &TcpListener,
    sample: &str,
    page: Option<&str>,
    response: &str,
    before_reply: impl FnOnce(),
) -> (String, String) {
    let (mut stream, _) = listener.accept().unwrap();
    let mut reader = BufReader::new(&stream);
    let mut path = String::new();
    reader.read_line(&mut path).unwrap();
    let mut length = 0;
    // Empty sample denotes a public endpoint that must receive no cookies.
    let mut account_matches = sample.is_empty();
    let mut origin = String::new();
    let mut referer = String::new();
    for header in reader.by_ref().lines() {
        let header = header.unwrap().to_lowercase();
        if header.is_empty() {
            break;
        }
        if let Some(size) = header.strip_prefix("content-length: ") {
            length = size.parse().unwrap();
        }
        if header.starts_with("cookie: ") {
            assert!(!sample.is_empty(), "unexpected cookie on a public request");
            account_matches = header.contains(&format!("bili_jct={sample}"));
        }
        if let Some(value) = header.strip_prefix("origin: ") {
            origin = value.to_owned();
        }
        if let Some(value) = header.strip_prefix("referer: ") {
            referer = value.to_owned();
        }
    }
    assert!(account_matches);
    if let Some(page) = page {
        assert_eq!(
            origin,
            url::Url::parse(page)
                .unwrap()
                .origin()
                .ascii_serialization()
        );
        assert_eq!(referer, page);
    }
    let mut bytes = vec![0; length];
    reader.read_exact(&mut bytes).unwrap();
    before_reply();
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{response}",
        response.len()
    )
    .unwrap();
    (path, String::from_utf8(bytes).unwrap())
}
