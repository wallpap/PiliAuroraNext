use super::*;
use crate::profile::DanmakuPreferences;
use std::collections::HashMap;

const SEGMENT_MS: u32 = 360_000;
// Allow an entire six-minute segment even at the player's minimum speed (0.5×).
const CACHE_TTL: Duration = Duration::from_secs(15 * 60);
const WIDTH: u32 = 1280;
const HEIGHT: u32 = 720;

// Read-only projection of DmSegMobileReply and DanmakuElem in the existing
// bilibili.community.service.dm.v1 contract.
#[derive(Message)]
pub(super) struct DanmakuSegment {
    #[prost(message, repeated, tag = "1")]
    pub(super) entries: Vec<Danmaku>,
}

#[derive(Message)]
pub(super) struct Danmaku {
    #[prost(uint64, tag = "1")]
    pub(super) id: u64,
    #[prost(uint32, tag = "2")]
    pub position_ms: u32,
    #[prost(uint32, tag = "3")]
    pub(super) mode: u32,
    #[prost(uint32, optional, tag = "5")]
    pub(super) color: Option<u32>,
    #[prost(string, tag = "6")]
    pub(super) mid_hash: String,
    #[prost(string, tag = "7")]
    pub content: String,
    #[prost(int32, tag = "9")]
    pub(super) weight: i32,
}

#[derive(Serialize)]
pub struct PlacedDanmaku {
    id: String,
    mine: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    original: Option<String>,
    pub position_ms: u32,
    pub mode: u32,
    pub y: u32,
    pub font_size: u32,
    pub argb: u32,
    pub duration_ms: u32,
    // Prefix maximum, shared with the Android canvas: a long fixed-speed
    // comment can outlive several shorter ones that started after it.
    pub latest_end_ms: u32,
    pub width: u32,
    pub content: String,
}

impl PlacedDanmaku {
    pub fn rolling_x(&self, elapsed: u64) -> i32 {
        WIDTH as i32
            - (elapsed * u64::from(WIDTH + self.width) / u64::from(self.duration_ms)) as i32
    }
}

struct Segment {
    cid: String,
    number: u32,
    loaded: Instant,
    entries: Arc<Vec<Danmaku>>,
}

#[derive(Default)]
pub(super) struct SegmentCache(Mutex<VecDeque<Segment>>);

impl SegmentCache {
    pub(super) fn invalidate(&self, cid: &str) {
        if let Ok(mut cache) = self.0.lock() {
            cache.retain(|segment| segment.cid != cid);
        }
    }

    fn get(&self, cid: &str, number: u32) -> Option<Arc<Vec<Danmaku>>> {
        self.0
            .lock()
            .ok()?
            .iter()
            .rev()
            .find(|segment| {
                segment.cid == cid
                    && segment.number == number
                    && segment.loaded.elapsed() < CACHE_TTL
            })
            .map(|segment| segment.entries.clone())
    }

    fn put(&self, cid: &str, number: u32, entries: Arc<Vec<Danmaku>>) {
        if let Ok(mut cache) = self.0.lock() {
            cache.retain(|entry| entry.cid != cid || entry.number != number);
            cache.push_back(Segment {
                cid: cid.into(),
                number,
                entries,
                loaded: Instant::now(),
            });
            while cache.len() > 2 {
                cache.pop_front();
            }
        }
    }
}

impl Catalog {
    pub fn danmaku(
        &self,
        cid: &str,
        segment: u32,
        options: &DanmakuPreferences,
    ) -> Result<Vec<PlacedDanmaku>> {
        options.validate()?;
        if !positive_id(cid) || !(1..=1000).contains(&segment) {
            return Err("弹幕分段无效".into());
        }
        if options.danmaku_opacity == Some(0.0) {
            return Ok(Vec::new());
        }
        let session = self.role_account(Role::Main);
        let current = self.segment_entries(cid, segment)?;
        // Include the previous tail when available. Starting placement from
        // the same rows also reserves occupied lanes across a segment edge.
        let previous = self.danmaku_cache.get(cid, segment - 1);
        let start = (segment - 1) * SEGMENT_MS;
        let entries = previous
            .iter()
            .flat_map(|data| data.iter())
            .chain(current.iter());
        let rules = self.playback_rules(&session)?;
        let sender = credentials(&session)
            .map(|account| danmaku_rules::sender_filter(account.uid()))
            .transpose()?;
        let mut result = place(
            entries.filter(|entry| !rules.blocks(entry)),
            options,
            sender.as_deref(),
        );
        self.check_role(Role::Main, role_revision(&session))?;
        result.retain(|entry| entry.position_ms + entry.duration_ms > start);
        Ok(result)
    }

    fn segment_entries(&self, cid: &str, segment: u32) -> Result<Arc<Vec<Danmaku>>> {
        if let Some(rows) = self.danmaku_cache.get(cid, segment) {
            return Ok(rows);
        }
        let rows = Arc::new(self.read_danmaku(cid, segment)?);
        self.danmaku_cache.put(cid, segment, rows.clone());
        Ok(rows)
    }

    pub(super) fn danmaku_page(
        &self,
        cid: &str,
        segment: u32,
        page: u32,
        revision: Option<u32>,
    ) -> Result<Value> {
        use serde_json::json;
        if !positive_id(cid) || !(1..=1000).contains(&segment) || !(1..=667).contains(&page) {
            return Err("弹幕页码无效".into());
        }
        let session = self.role_account(Role::Main);
        let owner = credentials(&session);
        if owner.map(|_| session.as_ref().unwrap().revision) != revision {
            return Err("主账号已变更".into());
        }
        let sender = owner
            .map(|account| danmaku_rules::sender_filter(account.uid()))
            .transpose()?;
        let rows = self.segment_entries(cid, segment)?;
        let rules = self.playback_rules(&session)?;
        let mut visible = rows
            .iter()
            .filter(|entry| !rules.blocks(entry))
            .skip((page - 1) as usize * 30);
        let items: Vec<_> = visible
            .by_ref()
            .take(30)
            .map(|entry| {
                json!({
                    "id":entry.id.to_string(),"ms":entry.position_ms,"text":entry.content,
                    "mine":sender.as_ref()==Some(&entry.mid_hash)
                })
            })
            .collect();
        self.check_role(Role::Main, role_revision(&session))?;
        Ok(json!({"items":items,"hasMore":visible.next().is_some()}))
    }

    fn read_danmaku(&self, cid: &str, segment: u32) -> Result<Vec<Danmaku>> {
        let bytes = self.get_bytes(&format!(
            "/x/v2/dm/web/seg.so?type=1&oid={cid}&segment_index={segment}"
        ))?;
        let mut entries = DanmakuSegment::decode(bytes.as_slice())
            .map_err(|_| "无法读取弹幕分段")?
            .entries;
        let start = (segment - 1) * SEGMENT_MS;
        entries.retain(|entry| {
            (start..start + SEGMENT_MS).contains(&entry.position_ms)
                && matches!(entry.mode, 1..=5)
                && !entry.content.trim().is_empty()
        });
        entries.sort_by_key(|entry| entry.position_ms);
        entries.truncate(20_000);
        entries.retain_mut(|entry| {
            entry.content = entry
                .content
                .chars()
                .filter(|ch| !ch.is_control())
                .take(512)
                .collect();
            !entry.content.is_empty()
        });
        Ok(entries)
    }
}

#[derive(Clone, Copy, Default)]
struct Lane {
    entered: u32,
    end: u32,
    rolling: bool,
    expanded_until: u32,
}

// Fixed messages reserve the whole lane. For rolling text both the entry
// and exit edges must be clear: a longer, faster line must not catch up.
fn place<'a>(
    entries: impl Iterator<Item = &'a Danmaku>,
    options: &DanmakuPreferences,
    sender: Option<&str>,
) -> Vec<PlacedDanmaku> {
    let base_size = (32.0 * options.danmaku_font_scale.unwrap_or(1.0)).round() as u32;
    let area = (f64::from(HEIGHT) * options.danmaku_show_area.unwrap_or(0.5)) as u32;
    let spacing =
        (f64::from(base_size) * options.danmaku_line_height.unwrap_or(1.6)).round() as u32;
    let count = (area.saturating_sub(12) / spacing).max(1) as usize;
    let mut lanes = vec![Lane::default(); count];
    let alpha = (255.0 * options.danmaku_opacity.unwrap_or(1.0)).round() as u32;
    let blocked = options.danmaku_block_type.as_deref().unwrap_or_default();
    let rolling_ms = (1000.0 * options.danmaku_duration.unwrap_or(7.0)) as u32;
    let static_ms = (1000.0 * options.danmaku_static_duration.unwrap_or(4.0)) as u32;
    let mut seen = HashSet::new();
    let mut merged = HashMap::<(&str, u8), usize>::new();
    let mut lines: Vec<(&Danmaku, u32)> = Vec::new();
    for entry in entries {
        let kind = match entry.mode {
            4 => 4,
            5 => 5,
            _ => 2,
        };
        let color = entry.color.unwrap_or(0xffffff) & 0xffffff;
        if blocked.contains(&kind)
            || (color != 0xffffff && blocked.contains(&6))
            || entry.weight < i32::from(options.danmaku_weight.unwrap_or(0))
            || !seen.insert((entry.position_ms, entry.mode, entry.content.as_str()))
        {
            continue;
        }
        if options.merge_danmaku == Some(true) {
            let window = if kind == 2 { rolling_ms } else { static_ms };
            let key = (entry.content.as_str(), kind);
            if let Some(&index) = merged.get(&key)
                && entry.position_ms - lines[index].0.position_ms < window.min(5000)
            {
                lines[index].1 += 1;
                continue;
            }
            merged.insert(key, lines.len());
        }
        lines.push((entry, 1));
    }
    let mut result = Vec::new();
    let mut latest_end_ms = 0;
    for (entry, occurrences) in lines {
        // Match rules before clipping to the visible line.
        let mut content: String = entry.content.chars().take(45).collect();
        if occurrences > 1 {
            let _ = write!(content, " ×{occurrences}");
        }
        let font_size = if options.merge_danmaku_scale.unwrap_or(true)
            && occurrences > u32::from(options.merge_danmaku_threshold.unwrap_or(7))
        {
            let scale = f64::from(occurrences)
                .log(options.merge_danmaku_log_base.unwrap_or(7.0))
                .clamp(1.0, 2.0);
            (f64::from(base_size) * scale).round() as u32
        } else {
            base_size
        };
        // Reserve adjacent lanes only when the enlarged text exceeds normal spacing.
        let span = (font_size.div_ceil(spacing) as usize).min(count);
        let width = content.chars().count() as u32 * font_size + 16;
        let start = entry.position_ms;
        let mut mode = if entry.mode <= 3 { 1 } else { entry.mode };
        let empty = |slot: &Lane| start >= slot.end;
        let mut index = match mode {
            4 => lanes
                .windows(span)
                .rposition(|slots| slots.iter().all(empty)),
            5 => lanes
                .windows(span)
                .position(|slots| slots.iter().all(empty)),
            _ => None,
        };
        if mode != 1
            && options.danmaku_static2_scroll == Some(true)
            && (width > WIDTH || index.is_none())
        {
            if blocked.contains(&2) {
                continue;
            }
            mode = 1;
        }
        let (duration_ms, traverse) = if mode == 1 {
            let (duration, traverse) = if options.danmaku_fixed_v == Some(true) {
                ((rolling_ms * (WIDTH + width)).div_ceil(WIDTH), rolling_ms)
            } else {
                (rolling_ms, rolling_ms * WIDTH / (WIDTH + width))
            };
            index = lanes.windows(span).position(|slots| {
                slots.iter().all(|slot| {
                    empty(slot)
                        || (slot.rolling && start >= slot.entered && start + traverse >= slot.end)
                })
            });
            // Only single-lane scrolling comments may overlap in massive mode.
            // Prefer the earliest clearing lane for stable placement after seeks.
            if index.is_none() && span == 1 && options.danmaku_massive_mode == Some(true) {
                index = lanes
                    .iter()
                    .enumerate()
                    .filter(|(_, lane)| lane.rolling && start >= lane.expanded_until)
                    .min_by_key(|(_, lane)| (lane.end, lane.entered))
                    .map(|(index, _)| index);
            }
            (duration, traverse)
        } else {
            (static_ms, 0)
        };
        let Some(index) = index else { continue };
        let end = start + duration_ms;
        for lane in &mut lanes[index..index + span] {
            lane.entered = lane.entered.max(end - traverse);
            lane.end = lane.end.max(end);
            lane.rolling = mode == 1;
            if span > 1 {
                lane.expanded_until = end;
            }
        }
        latest_end_ms = latest_end_ms.max(start + duration_ms);
        result.push(PlacedDanmaku {
            id: entry.id.to_string(),
            mine: sender == Some(entry.mid_hash.as_str()),
            original: (content != entry.content).then(|| entry.content.clone()),
            position_ms: start,
            mode,
            y: 8 + index as u32 * spacing,
            font_size,
            argb: (alpha << 24) | (entry.color.unwrap_or(0xffffff) & 0xffffff),
            duration_ms,
            latest_end_ms,
            width,
            content,
        });
    }
    result
}

#[derive(Default)]
pub struct DanmakuTrack(Vec<PlacedDanmaku>);

impl DanmakuTrack {
    pub fn segment_for(position_ms: u64) -> Option<u32> {
        let index = position_ms / u64::from(SEGMENT_MS);
        (index < 1000).then(|| index as u32 + 1)
    }

    pub fn replace(&mut self, entries: Vec<PlacedDanmaku>) {
        self.0 = entries;
    }

    pub fn frame(&self, position_ms: u64) -> impl Iterator<Item = &PlacedDanmaku> {
        let start = self
            .0
            .partition_point(|entry| u64::from(entry.latest_end_ms) <= position_ms);
        let end = self
            .0
            .partition_point(|entry| u64::from(entry.position_ms) <= position_ms);
        self.0[start..end].iter().filter(move |entry| {
            position_ms - u64::from(entry.position_ms) < u64::from(entry.duration_ms)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place<'a>(
        lines: impl Iterator<Item = &'a Danmaku>,
        prefs: &DanmakuPreferences,
    ) -> Vec<PlacedDanmaku> {
        super::place(lines, prefs, None)
    }

    #[test]
    fn hit_target_preserves_identity_and_unabridged_text_for_merged_lines() {
        let text = "长".repeat(60);
        let lines = [
            Danmaku {
                id: 9007199254740993,
                mid_hash: "abc".into(),
                ..line(1, 1, &text)
            },
            line(2, 1, &text),
        ];
        let prefs = DanmakuPreferences {
            merge_danmaku: Some(true),
            ..Default::default()
        };
        let rows = super::place(lines.iter(), &prefs, Some("abc"));
        assert_eq!(rows.len(), 1);
        assert!(rows[0].mine);
        assert_eq!(rows[0].id, "9007199254740993");
        assert_eq!(rows[0].original.as_deref(), Some(text.as_str()));
        assert!(rows[0].content.ends_with(" ×2"));
    }

    fn line(ms: u32, mode: u32, text: &str) -> Danmaku {
        Danmaku {
            position_ms: ms,
            mode,
            content: text.into(),
            weight: 5,
            ..Default::default()
        }
    }

    #[test]
    fn merged_size_respects_threshold_log_base_and_neighboring_lanes() {
        let mut lines: Vec<_> = (0..8).map(|ms| line(ms, 1, "赞")).collect();
        let mut prefs = DanmakuPreferences {
            merge_danmaku: Some(true),
            ..Default::default()
        };
        assert_eq!(place(lines[..7].iter(), &prefs)[0].font_size, 32);
        assert_eq!(place(lines.iter(), &prefs)[0].font_size, 34);
        prefs.merge_danmaku_threshold = Some(8);
        assert_eq!(place(lines.iter(), &prefs)[0].font_size, 32);
        prefs.merge_danmaku_threshold = Some(2);
        prefs.merge_danmaku_log_base = Some(2.0);
        lines.push(line(10, 5, "顶部"));
        let placed = place(lines.iter(), &prefs);
        assert_eq!(placed[0].font_size, 64);
        assert_eq!(placed[0].width, 4 * 64 + 16);
        assert!(placed[1].y >= placed[0].y + 64);
        prefs.merge_danmaku_scale = Some(false);
        assert_eq!(place(lines.iter(), &prefs)[0].font_size, 32);
    }

    #[test]
    fn layout_applies_color_opacity_weight_and_merges_before_occupying_lanes() {
        let lines = [
            line(0, 5, "顶部"),
            line(100, 4, "底部"),
            line(200, 1, "滚动"),
            line(300, 1, "滚动"),
            Danmaku {
                weight: 1,
                ..line(400, 1, "弱")
            },
            Danmaku {
                color: Some(0xff0000),
                ..line(500, 1, "红")
            },
        ];
        let mut prefs = DanmakuPreferences {
            danmaku_opacity: Some(0.5),
            danmaku_weight: Some(3),
            merge_danmaku: Some(true),
            danmaku_font_scale: Some(1.25),
            ..Default::default()
        };
        let placed = place(lines.iter(), &prefs);
        assert_eq!(placed.len(), 4);
        assert_eq!(placed[2].content, "滚动 ×2");
        assert_eq!(placed[2].font_size, 40);
        assert_eq!(placed[3].argb, 0x80ff0000);
        assert!(placed[0].y < placed[2].y && placed[2].y < placed[1].y && placed[1].y + 40 <= 360);
        prefs.danmaku_block_type = Some(vec![5, 4, 6]);
        let filtered = place(lines.iter(), &prefs);
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].y, 8);
    }

    #[test]
    fn massive_mode_only_overlaps_single_lane_scrolling_comments() {
        let lines = [line(0, 1, "甲"), line(1, 1, "乙"), line(2, 5, "顶")];
        let mut prefs = DanmakuPreferences {
            danmaku_show_area: Some(0.1),
            danmaku_massive_mode: Some(true),
            ..Default::default()
        };
        assert_eq!(place(lines.iter(), &prefs).len(), 2);
        let fixed = [line(0, 4, "底"), line(1, 1, "乙")];
        assert_eq!(place(fixed.iter(), &prefs).len(), 1);
        prefs.danmaku_line_height = Some(1.0);
        prefs.danmaku_show_area = Some(0.11);
        prefs.merge_danmaku = Some(true);
        let mut merged: Vec<_> = (0..8).map(|ms| line(ms, 1, "赞")).collect();
        merged.push(line(10, 1, "乙"));
        let placed = place(merged.iter(), &prefs);
        assert_eq!(placed[0].font_size, 34);
        assert_eq!(placed.len(), 1);
    }

    #[test]
    fn single_lane_prevents_overtakes_and_clears_expired_frames_during_seeks() {
        let lines = [
            line(100, 1, "短"),
            line(900, 1, &"长".repeat(40)),
            line(1000, 1, "短"),
            line(1400, 4, "静止"),
        ];
        let prefs = DanmakuPreferences {
            danmaku_show_area: Some(0.1),
            ..Default::default()
        };
        let placed = place(lines.iter(), &prefs);
        assert_eq!(placed.len(), 2);
        assert_eq!(placed[1].position_ms, 1000);
        assert_eq!(placed[1].rolling_x(0), 1280);
        let track = DanmakuTrack(placed);
        assert_eq!(track.frame(99).count(), 0);
        assert_eq!(track.frame(1000).count(), 2);
        assert_eq!(track.frame(7100).count(), 1);
        assert_eq!(track.frame(8000).count(), 0);
        assert_eq!(track.frame(500).count(), 1);
    }

    #[test]
    fn fixed_speed_and_overflow_keep_long_comments_visible_across_shorter_ones() {
        let lines = [
            line(0, 4, &"长".repeat(45)),
            line(100, 1, "短"),
            line(200, 5, "顶"),
        ];
        let mut prefs = DanmakuPreferences {
            danmaku_duration: Some(50.0),
            danmaku_fixed_v: Some(true),
            danmaku_static2_scroll: Some(true),
            danmaku_line_height: Some(2.0),
            ..Default::default()
        };
        let track = DanmakuTrack(place(lines.iter(), &prefs));
        assert_eq!(track.0[0].mode, 1);
        assert!(track.0[0].duration_ms > track.0[1].duration_ms);
        assert_eq!(track.0[1].y - track.0[0].y, 64);
        assert_eq!(track.0[0].rolling_x(25000), track.0[1].rolling_x(25000));
        assert_eq!(track.frame(60_000).count(), 1);
        assert_eq!(track.frame(500).count(), 3);
        assert_eq!(track.frame(110_000).count(), 0);
        prefs.danmaku_block_type = Some(vec![2]);
        let filtered = place(lines.iter(), &prefs);
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].mode, 5);
    }

    #[test]
    fn hidden_duplicates_do_not_suppress_visible_messages_or_merge_after_expiration() {
        let lines = [
            Danmaku {
                weight: 1,
                ..line(0, 5, "同文")
            },
            line(0, 5, "同文"),
            line(0, 5, "同文"),
            line(1000, 5, "同文"),
        ];
        let prefs = DanmakuPreferences {
            danmaku_weight: Some(3),
            danmaku_static_duration: Some(1.0),
            merge_danmaku: Some(true),
            ..Default::default()
        };
        let placed = place(lines.iter(), &prefs);
        assert_eq!(placed.len(), 2);
        assert_eq!(placed[0].content, "同文");
        assert_eq!(placed[0].y, placed[1].y);
    }

    #[test]
    fn account_rules_filter_cached_tail_and_current_entries_before_merging() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(crate::profile::tests::sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = std::thread::spawn(move || {
            crate::vod::test_http::serve(
                &listener,
                r#"{"code":0,"data":{"rule":[
                {"type":0,"filter":"广告"},{"type":1,"filter":"^spam"},{"type":2,"filter":"abc"}
            ]}}"#,
                || {},
            );
        });
        catalog
            .danmaku_cache
            .put("7", 1, Arc::new(vec![line(359_990, 5, "广告")]));
        catalog.danmaku_cache.put(
            "7",
            2,
            Arc::new(vec![
                line(360_000, 1, "SPAM"),
                Danmaku {
                    mid_hash: "abc".into(),
                    ..line(360_001, 1, "赞")
                },
                line(360_002, 1, "赞"),
            ]),
        );
        let prefs = DanmakuPreferences {
            merge_danmaku: Some(true),
            ..Default::default()
        };
        let visible = catalog.danmaku("7", 2, &prefs).unwrap();
        server.join().unwrap();
        assert_eq!(visible.len(), 1);
        assert_eq!(visible[0].content, "赞");
        assert_eq!(visible[0].y, 8);
        assert_eq!(catalog.danmaku_cache.get("7", 2).unwrap().len(), 3);
    }

    #[test]
    fn pages_keep_exact_ids_times_and_reject_stale_accounts() {
        let catalog = Catalog::default();
        let rows = (0..31)
            .map(|i| Danmaku {
                id: 9007199254740993 + u64::from(i),
                ..line(i, 1, "弹幕")
            })
            .collect();
        catalog.danmaku_cache.put("7", 1, Arc::new(rows));
        let first = catalog.danmaku_page("7", 1, 1, None).unwrap();
        assert_eq!(first["items"][0]["id"], "9007199254740993");
        assert_eq!(first["hasMore"], true);
        let last = catalog.danmaku_page("7", 1, 2, None).unwrap();
        assert_eq!(last["items"][0]["ms"], 30);
        assert_eq!(last["hasMore"], false);
        assert!(catalog.danmaku_page("7", 1, 1, Some(3)).is_err());
        assert!(catalog.danmaku_page("7", 0, 1, None).is_err());
    }

    #[test]
    fn editing_filters_reuses_raw_segments_and_reflows_the_previous_tail() {
        let catalog = Catalog::default();
        catalog
            .danmaku_cache
            .put("7", 1, Arc::new(vec![line(359_990, 5, "旧段")]));
        catalog
            .danmaku_cache
            .put("7", 2, Arc::new(vec![line(360_000, 1, "新段")]));
        catalog.danmaku_cache.0.lock().unwrap()[0].loaded -= Duration::from_secs(720);
        let first = catalog.danmaku("7", 2, &Default::default()).unwrap();
        assert_eq!(first.len(), 2);
        assert_ne!(first[0].y, first[1].y);
        let prefs = DanmakuPreferences {
            danmaku_block_type: Some(vec![5]),
            ..Default::default()
        };
        let second = catalog.danmaku("7", 2, &prefs).unwrap();
        assert_eq!(second.len(), 1);
        assert_eq!(second[0].y, 8);
    }
}
