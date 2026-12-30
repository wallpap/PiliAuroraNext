import { feeds } from "./DiscoverySession";
import type { Preferences } from "./Profile";

// The indices in Flutter backups refer to NavigationBarType and HomeTabType.
export const destinations = [
  { id: "home", label: "首页" },
  { id: "dynamics", label: "动态" },
  { id: "mine", label: "我的" },
] as const;
export const channels = [
  { id: "live", label: "直播" }, feeds[0], feeds[1], feeds[2],
  { id: "bangumi", label: "番剧" }, { id: "cinema", label: "影视" },
] as const;
export type Channel = typeof channels[number];
export type RootTab = typeof destinations[number]["id"];
export type BarKey = "navBarSort" | "tabBarSort";

export function barOrder(size: number, saved?: number[] | null) {
  const indices = Array.from({ length: size }, (_, index) => index);
  return saved ? [...new Set(saved.filter(index => indices.includes(index)))] : indices;
}

function visible<T>(items: readonly T[], saved?: number[] | null) {
  const order = barOrder(items.length, saved);
  return order.length ? order.map(index => items[index]) : [...items];
}

export function navigationLayout(preferences?: Partial<Preferences>) {
  const tabs = visible(destinations, preferences?.navBarSort);
  const home = visible(channels, preferences?.tabBarSort);
  const preferred = destinations[preferences?.defaultHomePage ?? 0] ?? destinations[0];
  return {
    tabs, home,
    initial: (tabs.includes(preferred) ? preferred : tabs[0]).id,
    channel: (home.find(item => item.id === "recommendations") ?? home[0]).id,
    side: !!preferences?.useSideBar,
    tabletDrawer: preferences?.optTabletNav !== false,
    floating: !!preferences?.floatingNavBar,
    material: preferences?.enableMYBar !== false,
  };
}
export type NavigationLayout = ReturnType<typeof navigationLayout>;
