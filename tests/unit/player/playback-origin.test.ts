import { describe, expect, it } from "vitest";
import { albumOrigin, originForPage, originRoute, readOriginRoute, readPlaybackOrigin } from "../../../src/player/playback-origin";

describe("queue origin navigation", () => {
  it("keeps a search query and its original filter when selecting a result from a particular provider", () => {
    const origin = originForPage("/search", "?source=all&q=春+雨&type=曲目&ignored=secret", undefined, "cloud");
    expect(origin.playbackOrigin).toEqual({ kind: "search", query: "春 雨", providerInstanceId: "cloud" });
    const params = new URLSearchParams(origin.playbackOriginRoute!.split("?")[1]);
    expect(Object.fromEntries(params)).toEqual({ source: "all", q: "春 雨", type: "曲目" });
  });
  it.each([
    ["/playlists/本地", "", { kind: "playlist", id: "本地" }],
    ["/discover/source/a%2Fb", "", { kind: "playlist", providerInstanceId: "source", platformId: "a/b" }],
    ["/discover/source/a%2Fb", "?from=recommendations", { kind: "recommendation", providerInstanceId: "source", platformId: "a/b" }],
    ["/recommendations/source/daily-songs", "", { kind: "recommendation", providerInstanceId: "source" }],
    ["/albums/release", "", { kind: "album", id: "release" }],
    ["/library", "?category=歌手&categoryId=artist", { kind: "artist", id: "artist" }],
    ["/library", "?category=专辑&categoryId=album&categoryQuery=live", { kind: "album", id: "album", query: "live" }],
    ["/library", "?category=文件夹&categoryId=dir&source=local", { kind: "folder", id: "dir", providerInstanceId: "local" }],
    ["/favorites", "?source=local", { kind: "favorites", providerInstanceId: "local" }],
    ["/recent", "", { kind: "recent" }],
    ["/works/work", "?contentType=album", { kind: "library", id: "work" }],
  ] as const)("recovers the navigation target for %s%s", (path, search, expected) => {
    const result = originForPage(path, search, "Title");
    expect(result.playbackOrigin).toMatchObject(expected);
    expect(readOriginRoute(result.playbackOriginRoute)).toBe(result.playbackOriginRoute);
  });
  it("targets the individual album when playing from its card and returns to an external playlist by platform ID", () => {
    expect(albumOrigin("a", "Album", "all").playbackOrigin).toEqual({ kind: "album", id: "a", name: "Album" });
    expect(originRoute({ kind: "playlist", platformId: "a/b?", providerInstanceId: "cloud" })).toBe("/discover/cloud/a%2Fb%3F");
    expect(originRoute({ kind: "recommendation", platformId: "a/b?", providerInstanceId: "cloud" })).toBe("/discover/cloud/a%2Fb%3F?from=recommendations");
  });
  it("rejects foreign routes and stores only bounded protocol fields without splitting Unicode characters", () => {
    for (const route of ["https://invalid", "//invalid", "/settings", "/discover/%E0%A4%A/id"]) expect(readOriginRoute(route)).toBeUndefined();
    expect(readPlaybackOrigin({ kind: "__proto__" })).toBeUndefined();
    expect(readPlaybackOrigin({ kind: "search", query: "a\0b", providerInstanceId: "a\0b" })).toEqual({ kind: "search", query: "ab" });
    expect(readPlaybackOrigin({ kind: "search", query: "🌙".repeat(260), url: "secret", providerInstanceId: "x".repeat(129) }))
      .toEqual({ kind: "search", query: "🌙".repeat(256) });
  });
});
