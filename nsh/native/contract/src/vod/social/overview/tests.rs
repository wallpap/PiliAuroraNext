use super::*;

#[test]
fn checks_owner_and_allows_missing_sections() {
    for data in [
        Value::Null,
        json!({"card":{"mid":"42"}}),
        json!({"card":{"mid":0}}),
    ] {
        assert!(overview(&data, "41").is_err());
    }
    let result = overview(&json!({}), "41").unwrap();
    assert_eq!(result["filters"], json!([]));
    assert!(result["upower"].is_null() && result["guards"].is_null());
    for key in [
        "videos",
        "coins",
        "likes",
        "favorites",
        "bangumi",
        "articles",
    ] {
        assert_eq!(result[key], json!({"count":null,"items":[]}));
    }
}

#[test]
fn supporter_previews_follow_space_visibility_and_counts() {
    let result = overview(
        &json!({
            "elec":{"list":[{"avatar":"https://example.org/private.jpg"},{},{},{}],"total":40},
            "guard":{"desc":"23人加入大航海","item":[{}]}
        }),
        "41",
    )
    .unwrap();
    assert_eq!(
        result["upower"],
        json!({"avatars":[null,null,null],"count":40})
    );
    assert_eq!(result["guards"], json!({"avatars":[null],"count":23}));
    let empty = overview(
        &json!({"elec":{"list":[],"total":4},"guard":{"item":[]}}),
        "41",
    )
    .unwrap();
    assert!(empty["upower"].is_null() && empty["guards"].is_null());
}

#[test]
fn filters_use_first_labeled_meta_in_contribution_order() {
    let opus = json!({"param":"opus", "filter":[
        {"text":" 全部 "}, {"meta":"all","text":"重复"},
        {"meta":"invalid&x", "text":"无效"}, {"meta":"pic_3-B", "text":" "},
        {"meta":"pic_3-B", "text":" ", "tab_name":"图片"},
        {"meta":"article", "text":"专栏", "tab_name":"次选"}
    ]});
    let data = json!({"tab2":[
        {"param":"dynamic","items":[{"param":"opus","filter":[{"text":"动态"}]}]},
        {"param":"contribute","items":[{"param":"video","filter":[{"text":"视频"}]},opus]}
    ]});
    assert_eq!(
        overview(&data, "1").unwrap()["filters"],
        json!([
            {"value":"all", "label":"全部"}, {"value":"pic_3-B", "label":"图片"},
            {"value":"article", "label":"专栏"}
        ])
    );
    assert!(valid_filter(&"a".repeat(64)));
    assert!(!valid_filter(&"a".repeat(65)));
    assert!(!valid_filter(""));
    assert!(!valid_filter("图文"));
}

#[test]
fn section_limits_apply_after_validation_and_deduplication() {
    let mut entries = vec![
        json!({"param":123,"title":" "}),
        json!({"param":"1","title":"first"}),
    ];
    entries.extend((1..=10).map(|id| json!({"param":id,"title":"entry","uri":format!("cv{id}")})));
    let group = json!({"count":90,"item":entries});
    let data = json!({
        "card":{"mid":41}, "archive":group, "coin_archive":group, "like_archive":group,
        "season":group, "article":group,
        "setting":{"fav_video":1,"coins_video":0,"likes_video":1,"bangumi":0},
        "favourite2":{"count":11,"item":[
            {"id":1,"title":"missing media_id"},
            {"media_id":9007199254740993_u64,"title":"收藏","count":20,"is_public":1,"cover":"https://example.org/x"},
            {"media_id":2,"title":"second"}
        ]}
    });
    let result = overview(&data, "41").unwrap();
    for (key, limit) in [
        ("videos", 8),
        ("coins", 4),
        ("likes", 4),
        ("bangumi", 6),
        ("articles", 1),
    ] {
        assert_eq!(result[key]["count"], 90);
        assert_eq!(result[key]["items"].as_array().unwrap().len(), limit);
    }
    assert_eq!(result["videos"]["items"][0]["title"], "first");
    assert_eq!(result["videos"]["items"][7]["address"], "av8");
    assert_eq!(result["bangumi"]["items"][5]["id"], "6");
    assert_eq!(result["articles"]["items"][0]["id"], "1");
    assert_eq!(result["coins"]["visible"], false);
    assert_eq!(result["likes"]["visible"], true);
    assert_eq!(result["bangumi"]["visible"], false);
    assert_eq!(
        result["favorites"],
        json!({"count":11,"visible":true,"items":[{
            "id":"9007199254740993","title":"收藏","count":20,"public":false,"cover":null,"selected":false
        }]})
    );
}

#[test]
fn favorite_count_is_numeric_even_when_missing() {
    let mut item = json!({"media_id":"7", "title":"收藏"});
    assert_eq!(favorite_card(&item).unwrap()["count"], 0);
    item["media_count"] = json!(9);
    assert_eq!(favorite_card(&item).unwrap()["count"], 9);
    item["count"] = json!(0);
    assert_eq!(favorite_card(&item).unwrap()["count"], 0);
}

#[test]
fn other_destinations_require_a_playable_uri_even_with_video_fields() {
    let mut item = json!({"goto":"article", "title":"链接", "param":"12", "bvid":"BV1234567890"});
    assert!(video_card(&item).is_none());
    for uri in [
        "bilibili://following/detail/cv123",
        "https://live.bilibili.com/123",
        "https://example.org/video/av12",
        "bilibili://video/0",
        "bilibili://video/12/path",
    ] {
        item["uri"] = json!(uri);
        assert!(video_card(&item).is_none(), "{uri}");
    }
    item["goto"] = json!("url");
    for (uri, expected) in [
        ("bilibili://video/34/?cid=123", "av34"),
        ("bilibili://video/av56", "av56"),
        ("bilibili://video/BV1234567891", "BV1234567891"),
        ("https://www.bilibili.com/video/av78", "av78"),
        ("https://www.bilibili.com/bangumi/play/ep90", "ep90"),
        ("bilibili://pgc/season/123", "ss123"),
    ] {
        item["uri"] = json!(uri);
        assert_eq!(video_card(&item).unwrap()["address"], expected);
    }
}

#[test]
fn archive_badges_precede_cooperation_and_interactive_labels() {
    let mut item = json!({
        "goto":"av", "title":"视频", "param":"42", "is_cooperation":true,
        "badges":[{"text":" 充电专属 "}, {}, {"text":" "}, {"text":"合作"}]
    });
    assert_eq!(video_card(&item).unwrap()["badge"], "充电专属|合作");
    item["badges"] = json!([{"text":null}]);
    assert_eq!(video_card(&item).unwrap()["badge"], "合作");
}

#[test]
fn video_cards_only_expose_routable_ids_and_cdn_thumbnails() {
    let mut item = json!({
        "param":"42", "title":" 视频 ", "is_cooperation":true, "is_steins":true,
        "cover":"//i0.hdslb.com/a.jpg?extra", "duration":100, "play":12, "danmaku":0, "ctime":17,
        "uri":"https://www.bilibili.com/bangumi/play/ep3?extra"
    });
    assert_eq!(
        video_card(&item).unwrap(),
        json!({
            "address":"av42","title":"视频","badge":"合作","duration":100,"views":12,
            "danmaku":0,"published":17,"cover":"https://i0.hdslb.com/a.jpg@480w_270h_1c.webp"
        })
    );
    item["bvid"] = json!("BV1234567890");
    item["cover"] = json!("https://example.org/a.jpg");
    item["is_cooperation"] = json!(false);
    let video = video_card(&item).unwrap();
    assert_eq!(video["address"], "BV1234567890");
    assert_eq!(video["badge"], "互动");
    assert!(video["cover"].is_null());
    item["is_pgc"] = json!(true);
    assert_eq!(video_card(&item).unwrap()["address"], "ep3");
    for (uri, address) in [
        ("bilibili://pgc/season/ep/45?extra", "ep45"),
        ("bilibili://bangumi/season/12", "ss12"),
    ] {
        item["uri"] = json!(uri);
        assert_eq!(video_card(&item).unwrap()["address"], address);
    }
    for uri in [
        "https://example.org/bangumi/play/ss2",
        "live1",
        "bilibili://pgc/season/ep/0",
    ] {
        item["uri"] = json!(uri);
        assert!(video_card(&item).is_none());
    }
    item["goto"] = json!("bangumi");
    assert_eq!(video_card(&item).unwrap()["address"], "ep42");
}
