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
    let (mut stream, _) = listener.accept().unwrap();
    let mut reader = BufReader::new(&stream);
    let mut path = String::new();
    reader.read_line(&mut path).unwrap();
    let mut length = 0;
    let mut account_matches = false;
    for header in reader.by_ref().lines() {
        let header = header.unwrap().to_lowercase();
        if header.is_empty() {
            break;
        }
        if let Some(size) = header.strip_prefix("content-length: ") {
            length = size.parse().unwrap();
        }
        if header.starts_with("cookie: ") {
            account_matches = header.contains(&format!("bili_jct={sample}"));
        }
    }
    assert!(account_matches);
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
