import 'package:pili_aurora_next/features/media_catalog/domain/bilibili_toy.dart';
import 'package:pili_aurora_next/features/media_catalog/domain/owner.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/argue_info.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/desc_v2.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/dimension.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/page.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/rights.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/staff.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/stat.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/ugc_season.dart';
import 'package:pili_aurora_next/core/parsing/parse_string.dart';

class VideoDetailData {
  String? bvid;
  int? aid;
  int? videos;
  int? copyright;
  String? pic;
  String? title;
  int? pubdate;
  int? ctime;
  String? desc;
  List<DescV2>? descV2;
  int? duration;
  Rights? rights;
  Owner? owner;
  VideoStat? stat;
  ArgueInfo? argueInfo;
  int? cid;
  Dimension? dimension;
  int? seasonId;
  bool? isUpowerExclusive;
  List<Part>? pages;
  UgcSeason? ugcSeason;
  List<Staff>? staff;
  String? redirectUrl;
  bool isPageReversed = false;

  Iterable<BilibiliToy> get toys sync* {
    final seen = <Uri>{};
    for (final part in descV2 ?? const <DescV2>[]) {
      for (final toy in part.toys.values) {
        if (seen.add(toy.uri)) yield toy;
      }
    }
  }

  VideoDetailData({
    this.bvid,
    this.aid,
    this.videos,
    this.copyright,
    this.pic,
    this.title,
    this.pubdate,
    this.ctime,
    this.desc,
    this.descV2,
    this.duration,
    this.rights,
    this.owner,
    this.stat,
    this.argueInfo,
    this.cid,
    this.dimension,
    this.seasonId,
    this.isUpowerExclusive,
    this.pages,
    this.ugcSeason,
    this.staff,
    this.redirectUrl,
  });

  factory VideoDetailData.fromJson(Map<String, dynamic> json) =>
      VideoDetailData(
        bvid: json['bvid'] as String?,
        aid: json['aid'] as int?,
        videos: json['videos'] as int?,
        copyright: json['copyright'] as int?,
        pic: json['pic'] as String?,
        title: json['title'] as String?,
        pubdate: json['pubdate'] as int?,
        ctime: json['ctime'] as int?,
        desc: json['desc'] as String?,
        descV2: DescV2.parseList(json['desc_v2'], json['desc']),
        duration: json['duration'] as int?,
        rights: json['rights'] == null
            ? null
            : Rights.fromJson(json['rights'] as Map<String, dynamic>),
        owner: json['owner'] == null
            ? null
            : Owner.fromJson(json['owner'] as Map<String, dynamic>),
        stat: json['stat'] == null
            ? null
            : VideoStat.fromJson(json['stat'] as Map<String, dynamic>),
        argueInfo: json['argue_info'] == null
            ? null
            : ArgueInfo.fromJson(json['argue_info'] as Map<String, dynamic>),
        cid: json['cid'] as int?,
        dimension: json['dimension'] == null
            ? null
            : Dimension.fromJson(json['dimension'] as Map<String, dynamic>),
        seasonId: json['season_id'] as int?,
        isUpowerExclusive: json['is_upower_exclusive'] as bool?,
        pages: (json['pages'] as List<dynamic>?)
            ?.map((e) => Part.fromJson(e as Map<String, dynamic>))
            .toList(),
        ugcSeason: json['ugc_season'] == null
            ? null
            : UgcSeason.fromJson(json['ugc_season'] as Map<String, dynamic>),
        staff: (json["staff"] as List?)
            ?.map((item) => Staff.fromJson(item))
            .toList(),
        redirectUrl: nonNullOrEmptyString(json['redirect_url']),
      );
}
