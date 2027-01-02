/// 作品只在 B 站宿主页打开。创作者的 iframe 地址不是登录入口。
final class BilibiliToy {
  const BilibiliToy._(this.uri, this.title, this.poster, this.subtitle);

  final Uri uri;
  final String title;
  final String? poster;
  final String? subtitle;

  static final _work = RegExp(r'^/toy/([A-Za-z0-9_-]+)(?:/index\.html|/)?$');
  static const _hosts = {'www.bilibili.com', 'bilibili.com', 'm.bilibili.com'};

  static Uri? destination(Uri? link) {
    if (link == null) return null;
    if (link.scheme == 'bilibili') {
      if (link.hasPort || link.authority.contains('@')) return null;
      if (link.host == 'toy' && link.path.length > 1) {
        link = link.replace(
          scheme: 'https',
          host: 'www.bilibili.com',
          path: '/toy${link.path}',
        );
      } else if (link.host == 'browser' || link.host == 'toy') {
        link = Uri.tryParse(link.queryParameters['url'] ?? '');
        if (link == null) return null;
      }
    }
    if (!(link.scheme == 'https' || link.scheme == 'http' || !link.hasScheme) ||
        !_hosts.contains(link.host) ||
        link.hasPort ||
        link.authority.contains('@')) {
      return null;
    }
    final slug = _work.firstMatch(link.path)?[1];
    if (slug == null || slug == 'intro' || slug == 'publish') return null;
    return link.replace(scheme: 'https', host: 'www.bilibili.com');
  }

  static BilibiliToy? parse(
    Object? url, {
    Object? title,
    Object? poster,
    Object? author,
    Object? stat,
  }) {
    if (url is! String) return null;
    final uri = destination(Uri.tryParse(url.trim()));
    if (uri == null) return null;
    String? label(Object? value) =>
        value is String && value.trim().isNotEmpty ? value.trim() : null;
    final info = [?label(author), ?label(stat)];
    return BilibiliToy._(
      uri,
      label(title) ?? uri.pathSegments[1],
      label(poster),
      info.isEmpty ? null : info.join(' · '),
    );
  }
}
