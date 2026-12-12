use super::*;
use crate::profile::{Command, tests::sample_profile};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread,
};

const EMPTY: Snapshot = Snapshot {
    like: false,
    coin: 0,
    favorite: false,
};

fn coin(amount: u8, limit: u8) -> Request {
    Request::Coin {
        expected: EMPTY,
        amount,
        limit,
        with_like: true,
    }
}

#[test]
fn validates_coin_limits_and_rechecks_the_confirmed_snapshot() {
    assert_eq!(coin_limit(&json!(1)), Some(2));
    assert_eq!(coin_limit(&json!(2)), Some(1));
    assert_eq!(coin_limit(&Value::Null), None);
    for invalid in [coin(0, 1), coin(2, 1), coin(3, 2), coin(1, 0)] {
        assert!(matches!(
            apply(invalid, EMPTY, |_, _| panic!()),
            Err(MutationError::Rejected(_))
        ));
    }
    let updated = Snapshot { coin: 1, ..EMPTY };
    for request in [
        coin(1, 2),
        Request::Triple {
            expected: EMPTY,
            limit: 2,
        },
    ] {
        let result = apply(request, updated, |_, _| panic!()).ok().unwrap();
        assert_eq!(result, updated.result("changed"));
    }
    let max = Request::Coin {
        expected: updated,
        limit: 1,
        amount: 1,
        with_like: false,
    };
    assert!(apply(max, updated, |_, _| panic!()).is_err());
}

#[test]
fn sends_web_like_values_once_and_never_treats_a_lost_receipt_as_a_rejection() {
    for liked in [true, false] {
        let request = Request::Like { liked };
        let before = Snapshot {
            like: !liked,
            ..EMPTY
        };
        let response = apply(request, before, |path, fields| {
            assert_eq!(path, "/x/web-interface/archive/like");
            assert_eq!(fields, [("like", if liked { "1" } else { "2" })]);
            Ok(Value::Null)
        })
        .ok()
        .unwrap();
        assert_eq!(response["snapshot"]["like"], liked);
        assert!(apply(Request::Like { liked: !liked }, before, |_, _| panic!()).is_ok());
    }
    assert!(matches!(
        apply(coin(1, 2), EMPTY, |_, _| Err(MutationError::Unknown)),
        Err(MutationError::Unknown)
    ));
    let response = apply(coin(1, 2), EMPTY, |_, _| Ok(json!({"like":false})))
        .ok()
        .unwrap();
    assert_eq!(response["state"], "partial");
    assert_eq!(response["snapshot"]["coin"], 1);
}

#[test]
fn merges_only_confirmed_triple_steps_without_fabricating_a_charge() {
    let liked = Snapshot {
        like: true,
        ..EMPTY
    };
    let receipt = json!({"like":false, "coin":true, "multiply":1, "fav":true});
    let confirmed = triple_receipt(liked, 2, &receipt).unwrap();
    assert_eq!(confirmed["state"], "confirmed");
    assert_eq!(confirmed["snapshot"]["coin"], 1);
    assert_eq!(
        triple_receipt(EMPTY, 2, &receipt).unwrap()["state"],
        "partial"
    );
    let no_coins = json!({"like":true,"coin":false,"fav":true,"multiply":2});
    assert_eq!(
        triple_receipt(EMPTY, 2, &no_coins).unwrap()["snapshot"]["coin"],
        0
    );
    for data in [
        json!({"coin":true,"like":true,"fav":true}),
        json!({"coin":true,"like":true,"multiply":1}),
        json!({"coin":true,"like":true,"fav":true,"multiply":2}),
        json!({"coin":true,"like":true,"fav":true,"multiply":-1}),
    ] {
        assert!(triple_receipt(EMPTY, 1, &data).is_none());
    }
    let complete = Snapshot {
        like: true,
        coin: 1,
        favorite: true,
    };
    assert!(
        apply(
            Request::Triple {
                expected: complete,
                limit: 2
            },
            complete,
            |_, _| panic!()
        )
        .is_ok()
    );
}

fn serve(listener: &TcpListener, response: &str, before_reply: impl FnOnce()) -> (String, String) {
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
            account_matches = header.contains("bili_jct=sample-a");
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

#[test]
fn replays_public_contract_with_an_account_change_between_check_and_spend() {
    for switch in [true, false] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let (path, _) = serve(
                &listener,
                r#"{"code":0,"data":{"like":false,"coin":0,"favorite":false}}"#,
                || {
                    if switch {
                        profile
                            .command(Command::Assign {
                                revision: 1,
                                role: Role::Main,
                                uid: Some("9007199254740999".into()),
                            })
                            .unwrap();
                    }
                },
            );
            assert!(
                path.starts_with("GET /x/web-interface/archive/relation?aid=9007199254740993 ")
            );
            if !switch {
                let (path, form) = serve(&listener, r#"{"code":0,"data":{"like":true}}"#, || {});
                assert!(path.starts_with("POST /x/web-interface/coin/add "));
                assert_eq!(
                    form,
                    "aid=9007199254740993&csrf=sample-a&multiply=2&select_like=1"
                );
            }
        });
        let query = serde_json::from_value(json!({
            "action":"videoReaction", "aid":"9007199254740993", "roleRevision":revision,
            "request":{"kind":"coin", "expected":EMPTY, "limit":2, "amount":2, "withLike":true},
        }))
        .unwrap();
        let result = catalog.query(query);
        server.join().unwrap();
        if switch {
            assert!(result.unwrap_err().contains("账号用途已变更"));
        } else {
            assert_eq!(
                result.unwrap(),
                Snapshot {
                    like: true,
                    coin: 2,
                    ..EMPTY
                }
                .result("confirmed")
            );
        }
        assert!(catalog.reaction_writes.lock().unwrap().is_empty());
    }
}

#[test]
fn blocks_overlapping_writes_and_invalid_reads_before_any_network_call() {
    let profile = sample_profile();
    let revision = profile.role_account(Role::Main).unwrap().revision;
    let catalog = Catalog {
        profile: Some(profile),
        origin: String::new(),
        ..Catalog::default()
    };
    catalog
        .reaction_writes
        .lock()
        .unwrap()
        .insert((revision, 42));
    assert!(
        catalog
            .video_reaction("42", revision, Request::Read)
            .unwrap_err()
            .contains("处理中")
    );
    assert!(
        catalog
            .video_reaction("042", revision, coin(1, 2))
            .unwrap_err()
            .contains("处理中")
    );
    assert!(
        catalog
            .video_reaction("42", revision + 1, coin(1, 2))
            .unwrap_err()
            .contains("主账号")
    );
    let _guard = catalog.favorite_write.lock().unwrap();
    let result = catalog
        .video_reaction(
            "43",
            revision,
            Request::Triple {
                expected: EMPTY,
                limit: 2,
            },
        )
        .unwrap();
    assert_eq!(result["state"], "rejected");
    assert!(result["message"].as_str().unwrap().contains("收藏"));
}
