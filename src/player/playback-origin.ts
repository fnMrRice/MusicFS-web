import type { PlaybackOrigin, SourceTrack } from "../api/types";
import { tr } from "../i18n";

export type QueueOrigin = Pick<SourceTrack, "playbackOrigin" | "playbackOriginRoute">;
const labels: Record<PlaybackOrigin["kind"], string> = {
  playlist: "歌单", album: "专辑", artist: "歌手", search: "搜索", library: "曲目列表",
  queue: "播放队列", recommendation: "推荐", favorites: "我的收藏", recent: "最近播放", folder: "文件夹",
};
const categoryKinds: Record<string, PlaybackOrigin["kind"]> = { "专辑": "album", "歌手": "artist", "文件夹": "folder" };

export function readPlaybackOrigin(value: unknown): PlaybackOrigin | undefined {
  if (!value || typeof value !== "object" || !("kind" in value) || typeof value.kind !== "string" || !Object.hasOwn(labels, value.kind)) return;
  const origin: PlaybackOrigin = { kind: value.kind as PlaybackOrigin["kind"] };
  const limits = { id: 512, name: 512, providerInstanceId: 128, platformId: 256, query: 256 };
  for (const key of ["id", "name", "query", "providerInstanceId", "platformId"] as const) {
    const field = (value as Record<string, unknown>)[key];
    if (typeof field !== "string") continue;
    const displayText = key === "name" || key === "query";
    const normalized = (displayText ? field.replaceAll("\0", "") : field).trim();
    if (!normalized || normalized.includes("\0")) continue;
    const chars = Array.from(normalized);
    if (chars.length <= limits[key]) origin[key] = normalized;
    else if (displayText) origin[key] = chars.slice(0, limits[key]).join("");
  }
  return origin;
}

// 路由只保留浏览筛选。查询中的其他字段不会进入队列缓存和歌单条目。
export function originForPage(path: string, search: string, name?: string, searchProvider?: string): QueueOrigin {
  const segments = path.split("/");
  if (segments[0] || path.includes("\\") || path.includes("#") || path.includes("?")) return {};
  let parts: string[];
  try { parts = segments.slice(1).map(decodeURIComponent); } catch { return {}; }
  const [page, id, external] = parts;
  const params = new URLSearchParams(search);
  const source = params.get("source");
  const providerInstanceId = source && source !== "all" ? source : undefined;
  let origin: PlaybackOrigin;
  let filters: string[] = [];
  if (page === "library" && parts.length === 1) {
    filters = ["category", "categoryId", "unknownCategory", "categoryQuery", "source", "unscrapedOnly"];
    const category = params.get("category") || "";
    const kind = Object.hasOwn(categoryKinds, category) ? categoryKinds[category] : "library";
    origin = { kind, id: params.get("categoryId") ?? undefined, name, query: params.get("categoryQuery") ?? undefined, providerInstanceId };
  } else if (page === "search" && parts.length === 1) {
    filters = ["q", "source", "type"];
    origin = { kind: "search", query: params.get("q") ?? undefined, providerInstanceId: searchProvider ?? providerInstanceId };
  } else if (page === "discover" && id && external && parts.length === 3) {
    const recommended = params.get("from") === "recommendations";
    filters = recommended ? ["from"] : [];
    origin = { kind: recommended ? "recommendation" : "playlist", platformId: external, providerInstanceId: id, name };
  } else if (page === "recommendations" && id && external === "daily-songs" && parts.length === 3) {
    origin = { kind: "recommendation", providerInstanceId: id, name };
  } else if (page === "playlists" && id && parts.length === 2) {
    origin = { kind: "playlist", id, name };
  } else if (page === "albums" && id && parts.length === 2) {
    origin = { kind: "album", id, name };
  } else if ((page === "favorites" || page === "recent") && parts.length === 1) {
    filters = ["source", "type"];
    origin = { kind: page, providerInstanceId };
  } else if (page === "works" && id && parts.length === 2) {
    filters = ["contentType"];
    origin = { kind: "library", id, name };
  } else return {};
  const selected = new URLSearchParams();
  for (const key of filters) if (params.has(key)) selected.set(key, params.get(key)!);
  return { playbackOrigin: readPlaybackOrigin(origin), playbackOriginRoute: path + (selected.size ? "?" + selected : "") };
}

export function readOriginRoute(route: unknown): string | undefined {
  if (typeof route !== "string") return;
  const i = route.indexOf("?");
  return originForPage(i < 0 ? route : route.slice(0, i), i < 0 ? "" : route.slice(i)).playbackOriginRoute;
}

export function albumOrigin(id: string, name: string, provider: string): QueueOrigin {
  const params = new URLSearchParams({ category: "专辑" });
  if (id) params.set("categoryId", id); else params.set("unknownCategory", "1");
  if (provider !== "all") params.set("source", provider);
  return originForPage("/library", params.toString(), name);
}

export function originLabel(origin: PlaybackOrigin): string {
  if (origin.kind === "search" && origin.query) return tr("搜索「{0}」", { 0: origin.query });
  return origin.name || tr(labels[origin.kind]);
}

export function originRoute(origin: PlaybackOrigin): string | undefined {
  const query = new URLSearchParams();
  const scoped = (page: string) => page + (query.size ? "?" + query : "");
  if (origin.providerInstanceId) query.set("source", origin.providerInstanceId);
  switch (origin.kind) {
    case "playlist":
      if (origin.id) return "/playlists/" + encodeURIComponent(origin.id);
      if (origin.providerInstanceId && origin.platformId) return "/discover/" + encodeURIComponent(origin.providerInstanceId) + "/" + encodeURIComponent(origin.platformId);
      return;
    case "recommendation":
      if (origin.providerInstanceId && origin.platformId) return "/discover/" + encodeURIComponent(origin.providerInstanceId) + "/" + encodeURIComponent(origin.platformId) + "?from=recommendations";
      return origin.providerInstanceId ? "/recommendations/" + encodeURIComponent(origin.providerInstanceId) + "/daily-songs" : "/recommendations";
    case "search":
      if (origin.query) query.set("q", origin.query);
      return scoped("/search");
    case "album":
    case "artist":
    case "folder":
      query.set("category", labels[origin.kind]);
      if (origin.id) query.set("categoryId", origin.id);
      else if (origin.name) query.set("categoryQuery", origin.name);
      return scoped("/library");
    case "library": return scoped("/library");
    case "favorites": return scoped("/favorites");
    case "recent": return "/recent";
    case "queue": return;
  }
}

export function withQueueOrigin(track: SourceTrack, origin: QueueOrigin): SourceTrack {
  return origin.playbackOrigin ? { ...track, ...origin } : track;
}
