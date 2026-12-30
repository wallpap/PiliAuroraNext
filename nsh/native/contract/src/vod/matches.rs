use super::*;

#[derive(Serialize)]
pub(super) struct Contest {
    id: String,
    title: String,
    stage: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    logo: Option<String>,
    home: Option<Team>,
    away: Option<Team>,
    room: Option<String>,
    playback: Option<String>,
    status: Option<u64>,
    start: Option<u64>,
}

#[derive(Serialize)]
struct Team {
    name: String,
    logo: Option<String>,
    score: Option<u64>,
}

fn text(value: &Value) -> String {
    strip_highlights(value.as_str().unwrap_or_default())
        .trim()
        .to_owned()
}

fn playback(input: &str) -> Option<String> {
    match content_link(input).ok()? {
        ContentLink::Video(id, Some(page)) => {
            Some(format!("https://www.bilibili.com/video/{id}?p={page}"))
        }
        ContentLink::Video(id, None) => Some(id),
        _ => None,
    }
}

fn team(row: &Value, score: &Value) -> Option<Team> {
    let name = text(&row["title"]);
    if name.is_empty() {
        return None;
    }
    Some(Team {
        name,
        logo: logo(row),
        score: score.as_u64(),
    })
}

pub(super) fn search_contest(row: &Value) -> Option<Contest> {
    let home = team(&row["homeTeam"], &row["homeScore"]);
    let away = team(&row["awayTeam"], &row["awayScore"]);
    let title = text(&row["season"]["title"]);
    if (home.is_none() || away.is_none()) && title.is_empty() {
        return None;
    }
    Some(Contest {
        id: blacklist::uid(&row["ID"])?.to_string(),
        title,
        stage: text(&row["gameStage"]),
        home,
        away,
        logo: logo(&row["season"]),
        room: blacklist::uid(&row["liveRoom"]).map(|id| id.to_string()),
        playback: row["playback"].as_str().and_then(playback),
        status: row["contestStatus"].as_u64(),
        start: row["stime"].as_u64(),
    })
}

fn logo(row: &Value) -> Option<String> {
    let src = row["logoFull"].as_str().or_else(|| row["logo"].as_str())?;
    if src.starts_with('/') && !src.starts_with("//") {
        thumbnail(&format!("https://i1.hdslb.com{src}"), "160w_160h_1c")
    } else {
        thumbnail(src, "160w_160h_1c")
    }
}

impl Catalog {
    pub(super) fn match_info(&self, cid: &str, revision: Option<u32>) -> Result<Contest> {
        if !crate::profile::valid_uid(cid) {
            return Err("赛事标识无效，请重新打开页面".into());
        }
        let session = self.main_reader(revision)?;
        let data = self.get_data_for(
            "/x/esports/match/info",
            &[("cid", cid), ("platform", "2")],
            credentials(&session),
        )?;
        self.check_role(Role::Main, role_revision(&session))?;
        let row = &data["contest"];
        if !row.is_object()
            || (!row["id"].is_null() && blacklist::uid(&row["id"]) != cid.parse().ok())
        {
            return Err("未找到比赛详情".into());
        }
        Ok(Contest {
            id: cid.to_owned(),
            title: text(&row["season"]["title"]),
            stage: text(&row["game_stage"]),
            home: if row["home_id"] == 0 {
                None
            } else {
                team(&row["home_team"], &row["home_score"])
            },
            away: if row["away_id"] == 0 {
                None
            } else {
                team(&row["away_team"], &row["away_score"])
            },
            logo: logo(&row["season"]),
            room: blacklist::uid(&row["live_room"]).map(|id| id.to_string()),
            playback: row["playback"].as_str().and_then(playback),
            status: row["contest_status"].as_u64(),
            start: row["stime"].as_u64(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::serve;
    use serde_json::json;
    use std::{net::TcpListener, thread};

    #[test]
    fn match_info_checks_the_main_reader_and_projects_the_contest() {
        for change in [false, true] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let profile = sample_profile();
            let revision = profile.role_account(Role::Main).unwrap().revision;
            let catalog = Catalog {
                profile: Some(profile.clone()),
                origin: format!("http://{}", listener.local_addr().unwrap()),
                ..Catalog::default()
            };
            assert!(catalog.match_info("0", Some(revision)).is_err());
            assert!(catalog.match_info("42", None).is_err());
            let server = thread::spawn(move || {
                let body = json!({"code":0,"data":{"contest":{
                    "id":9007199254740993_u64,"season":{"title":"春季赛"}, "game_stage":"决赛",
                    "home_team":{"title":"甲","logo":"/bfs/a.png"},"away_team":{"title":"乙","logo":"https://invalid.test/a"},
                    "home_score":2,"away_score":0,"contest_status":2,"live_room":42,"stime":123
                }}});
                serve(&listener, &body.to_string(), || {
                    if change {
                        profile
                            .command(Command::Assign {
                                role: Role::Main,
                                uid: None,
                                revision: 1,
                            })
                            .unwrap();
                    }
                })
                .0
            });
            let query = serde_json::from_value(
                json!({"action":"matchInfo","cid":"9007199254740993","roleRevision":revision}),
            )
            .unwrap();
            let result = catalog.query(query);
            assert!(
                server
                    .join()
                    .unwrap()
                    .contains("/x/esports/match/info?cid=9007199254740993&platform=2")
            );
            if change {
                assert!(result.is_err());
            } else {
                assert_eq!(
                    result.unwrap(),
                    json!({
                        "id":"9007199254740993","title":"春季赛","stage":"决赛","status":2,"room":"42","start":123,"playback":null,
                        "home":{"name":"甲","logo":"https://i1.hdslb.com/bfs/a.png@160w_160h_1c.webp","score":2},
                        "away":{"name":"乙","logo":null,"score":0}
                    })
                );
            }
        }
    }
}
