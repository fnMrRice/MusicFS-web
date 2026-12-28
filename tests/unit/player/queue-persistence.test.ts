import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlaybackQueue } from "../../../src/player/playback-queue";
import { QueuePersistence } from "../../../src/player/queue-persistence";
import { track } from "../../fixtures/dto";

const key = "musicfs:playback-queue:v1";
const server = "https://musicfs.test/api/v1";
const user = "listener";
const saved = new Map<string, string>();
const first = { ...track, sourceTrackId: "first" };
const second = { ...track, sourceTrackId: "second" };
const third = { ...track, sourceTrackId: "third" };
const fourth = { ...track, sourceTrackId: "fourth" };
const empty = { items: [], index: -1, mode: "sequence" };

beforeEach(() => {
  saved.clear();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => saved.get(name) ?? null,
    setItem: (name: string, value: string) => { saved.set(name, value); },
    removeItem: (name: string) => { saved.delete(name); },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

function connected() {
  const queue = new PlaybackQueue(() => 0);
  const persistence = new QueuePersistence(queue);
  persistence.setServer(server);
  return { queue, persistence };
}
function cache(queue: unknown) {
  saved.set(key, JSON.stringify({ serverAddress: server, userId: user, queue }));
}

describe("queue persistence", () => {
  it("keeps distinct segments and the full file across queue navigation and refresh", () => {
    const { queue } = connected();
    const a = { ...first, cue: { startFrames: 0, endFrames: 750, ignored: "extra" } };
    const b = { ...first, cue: { startFrames: 750 } };
    const whole = { ...first, cue: { startFrames: 0 } };
    queue.replace(b, [a, b, first, { ...b }, whole]);
    queue.commitSelection();
    expect(queue.value.index).toBe(1);
    queue.playNext([whole]);
    const restored = connected().queue;
    expect(restored.value.items.map(item => item.cue)).toEqual([{ startFrames: 0, endFrames: 750 }, b.cue, whole.cue, undefined]);
    expect(restored.value.index).toBe(1);
    expect(restored.advance(1)?.cue).toEqual(whole.cue);
    restored.commitSelection();
    expect(restored.advance(-1)?.cue).toEqual(b.cue);
  });

  it("rejects an invalid cached segment instead of playing the full source", () => {
    cache({ items: [{ ...first, cue: { startFrames: 12, endFrames: 1 } }], index: 0, mode: "sequence" });
    expect(connected().queue.value).toEqual(empty);
  });

  it("updates a repeated pair from the new page while keeping other versions, artist links and autoplay origins after refresh", () => {
    const { queue } = connected();
    const search = { kind: "search" as const, query: "夜" };
    const playlist = { kind: "playlist" as const, id: "mix", name: "Mix" };
    const album = { kind: "album" as const, id: "a", name: "Album" };
    const dynamic = { ...first, playbackSelection: { trackId: "song", forcedSourceTrackId: null }, playbackOrigin: search,
      catalogArtists: [{ artistId: "a1", name: "Artist" }], playbackOriginRoute: "/search?q=夜" };
    const fixed = { ...dynamic, playbackSelection: { trackId: "song", forcedSourceTrackId: "first" } };
    queue.enqueue([dynamic, fixed, second]);
    queue.selectOrAppend({ ...dynamic, playbackOrigin: playlist, playbackOriginRoute: "/playlists/mix" });
    queue.commitSelection();
    queue.playNext([{ ...fixed, playbackOrigin: album, playbackOriginRoute: "/albums/a" }]);
    queue.enqueue([fixed], false);
    queue.shuffle();
    const restored = connected().queue;
    expect(restored.value.items).toHaveLength(3);
    expect(restored.value.items[restored.value.index]).toMatchObject({ playbackOrigin: playlist, playbackOriginRoute: "/playlists/mix", catalogArtists: dynamic.catalogArtists });
    expect(restored.advance(1, true)).toMatchObject({ playbackSelection: fixed.playbackSelection, playbackOrigin: album, playbackOriginRoute: "/albums/a" });
    expect(restored.value.items.find(item => item.sourceTrackId === second.sourceTrackId)?.playbackOrigin).toBeUndefined();
  });
  it("reuses track metadata and only writes committed skips while navigating a large queue", () => {
    const { queue } = connected();
    const readTitle = vi.fn(() => 'Title "quoted"');
    const items = Array.from({ length: 500 }, (_, index) => ({
      ...track, sourceTrackId: String(index), get title() { return readTitle(); },
    }));
    queue.replace(items[0], items);
    queue.commitSelection();
    const write = vi.spyOn(localStorage, "setItem");
    readTitle.mockClear();
    for (let i = 0; i < 20; i++) {
      queue.advance(1);
      queue.commitSelection();
    }
    expect({ titleReads: readTitle.mock.calls.length, writes: write.mock.calls.length })
      .toEqual({ titleReads: 0, writes: 20 });
    const restored = connected().queue.value;
    expect(restored.index).toBe(20);
    expect(restored.items[20].title).toBe('Title "quoted"');
  });

  it("retries a failed storage write when the same snapshot is published again", () => {
    const { queue } = connected();
    queue.replace(first, [first, second]);
    queue.commitSelection();
    queue.advance(1);
    vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => { throw new Error("Storage unavailable"); });
    queue.commitSelection();
    expect(JSON.parse(saved.get(key)!).queue.index).toBe(0);
    queue.commitSelection();
    expect(connected().queue.value.index).toBe(1);
  });

  it("restores the authenticated source artwork path and drops untrusted proxy URLs", () => {
    const path = "/api/v1/source-tracks/first/online-artwork";
    connected().queue.enqueue([{ ...first, onlineCoverPath: path }, { ...second, onlineCoverPath: "https://cdn.invalid/signed" }]);
    const [online, invalid] = connected().queue.value.items;
    expect(online.onlineCoverPath).toBe(path);
    expect(invalid.onlineCoverPath).toBeUndefined();
    expect(saved.get(key)).not.toContain("cdn.invalid");
  });
  it("restores and deduplicates legacy entries, remapping their selected occurrence and priorities", () => {
    cache({ items: [first, second, first], index: 2, priority: [1, 1], mode: "repeat-one" });
    expect([...saved.keys()]).toEqual([key]);
    expect(JSON.parse(saved.get(key)!)).toMatchObject({ serverAddress: server });

    const restored = connected().queue;
    expect(restored.snapshot()).toMatchObject({ items: [first, second], index: 0, priority: [1], mode: "repeat-one" });
  });

  it("clears the shared cache on server changes and cannot restore an earlier server", () => {
    const { queue, persistence } = connected();
    queue.enqueue([first]);
    persistence.setServer("https://other.test/api/v1");
    expect(queue.value).toEqual(empty);
    expect(saved.has(key)).toBe(false);
    queue.enqueue([second]);
    persistence.setServer(server);
    expect(queue.value).toEqual(empty);
    expect(saved.has(key)).toBe(false);
    persistence.setServer("https://other.test/api/v1");
    expect(queue.value).toEqual(empty);
  });

  it("restores a queue written by an earlier version for the same server", () => {
    cache({ items: [first], index: 0, mode: "sequence" });
    expect(connected().queue.value.items).toMatchObject([first]);
  });

  it("detaches without deleting saved entries and clears both memory and cache on logout", () => {
    const { queue, persistence } = connected();
    queue.enqueue([first]);
    const previous = saved.get(key);
    persistence.detach();
    queue.enqueue([second]);
    expect(queue.value.items).toEqual([first, second]);
    expect(saved.get(key)).toBe(previous);
    persistence.clear();
    expect(queue.value).toEqual(empty);
    expect(saved.has(key)).toBe(false);
    queue.enqueue([third]);
    expect(saved.has(key)).toBe(false);
  });

  it.each([
    "{broken",
    "null",
    JSON.stringify({ serverAddress: server, userId: user, queue: { items: "invalid", mode: "sequence" } }),
    JSON.stringify({ serverAddress: server, userId: user, queue: { items: [first], mode: "invalid" } }),
    JSON.stringify({ serverAddress: server, userId: user, queue: { items: [null], mode: "sequence" } }),
    JSON.stringify({ serverAddress: server, userId: user, queue: { items: [{ ...first, sourceTrackId: "" }], mode: "sequence" } }),
    JSON.stringify({ serverAddress: server, userId: user, queue: { items: [{ ...first, availability: "unavailable" }], mode: "sequence" } }),
  ])("ignores corrupt or invalid cached data: %s", (value) => {
    saved.set(key, value);
    const { queue } = connected();
    expect(queue.value).toEqual(empty);
    expect(() => queue.enqueue([second])).not.toThrow();
    expect(connected().queue.value.items).toMatchObject([second]);
  });

  it.each([-2, 2, 0.5, "1", null])("sanitizes invalid selection %s and navigation indices", (index) => {
    cache({ items: [first, second], index, mode: "shuffle",
      history: [0, -1, 0.5, "1", 1, 99], future: [null, 0], priority: [1, 2, "0"] });
    const { queue } = connected();
    expect(queue.snapshot()).toMatchObject({ index: -1, history: [0, 1], future: [0], priority: [1] });
  });

  it("keeps queue operations usable when local storage is blocked", () => {
    const blocked = () => { throw new Error("Storage unavailable"); };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    const { queue, persistence } = connected();
    expect(() => {
      queue.enqueue([first, second]);
      queue.select(1);
      queue.setMode("repeat-all");
    }).not.toThrow();
    expect(queue.value).toMatchObject({ items: [first, second], index: 1, mode: "repeat-all" });
    expect(() => persistence.clear()).not.toThrow();
    expect(queue.value).toEqual(empty);
  });

  it("stores and restores only approved track metadata without version trees or unknown fields", () => {
    const { queue } = connected();
    const decorated = { ...first, versions: [second], playback: { sessionId: "old-session" }, unknown: "ignored" };
    queue.enqueue([decorated]);
    const stored = JSON.parse(saved.get(key)!).queue.items[0];
    expect(stored).toMatchObject(first);
    for (const field of ["versions", "playback", "unknown"]) expect(stored).not.toHaveProperty(field);

    // 即使缓存被外部改写，恢复时也再次验证字段与元数据类型。
    cache({ items: [{ ...decorated, title: false, artists: ["Artist", 42], durationMs: -1 }], index: 0, mode: "sequence" });
    const restored = connected().queue.value.items[0];
    expect(restored).toMatchObject({ sourceTrackId: "first", title: null, artists: ["Artist"], durationMs: null });
    for (const field of ["versions", "playback", "unknown"]) expect(restored).not.toHaveProperty(field);
  });

  it("restores the track identity and source choice for playlist and favorite entries", () => {
    const { queue } = connected();
    const followDefault = { trackId: "song", forcedSourceTrackId: null };
    const forced = { trackId: "song", forcedSourceTrackId: second.sourceTrackId };
    queue.enqueue([{ ...first, playbackSelection: followDefault }, { ...second, playbackSelection: forced }]);
    expect(JSON.parse(saved.get(key)!).queue.items.map(({ trackId, versionId }: {trackId: string; versionId: string | 0}) =>
      [trackId, versionId])).toEqual([["song", 0], ["song", "second"]]);
    queue.select(1);
    const restored = connected().queue.value;
    expect(restored.index).toBe(1);
    expect(restored.items.map(item => item.playbackSelection)).toEqual([followDefault, forced]);
  });

  it("restores the outgoing track until the selection has completed its fade", () => {
    const { queue } = connected();
    queue.replace(first, [first, second]);
    queue.commitSelection();
    queue.advance(1);
    expect(connected().queue.value.index).toBe(0);
    queue.commitSelection();
    expect(connected().queue.value.index).toBe(1);
  });

  it("restores shuffle history and forward navigation across refresh", () => {
    const { queue } = connected();
    queue.replace(first, [first, second, third]);
    queue.setMode("shuffle");
    queue.commitSelection();
    queue.select(1); queue.commitSelection();
    queue.select(2); queue.commitSelection();
    queue.advance(-1); queue.commitSelection();

    const restored = connected().queue;
    expect(restored.snapshot()).toMatchObject({ index: 1, history: [0], future: [2] });
    expect(restored.advance(-1)?.sourceTrackId).toBe("first");
    restored.commitSelection();
    expect(restored.advance(1)?.sourceTrackId).toBe("second");
    restored.commitSelection();
    expect(restored.advance(1)?.sourceTrackId).toBe("third");
  });

  it("preserves play-next priority after shuffling and refreshing", () => {
    const { queue } = connected();
    queue.replace(first, [first, second]);
    queue.setMode("shuffle");
    queue.commitSelection();
    queue.playNext([third, fourth]);
    queue.shuffle();

    const restored = connected().queue;
    expect(restored.advance(1, true)?.sourceTrackId).toBe("third");
    restored.commitSelection();
    expect(restored.advance(1, true)?.sourceTrackId).toBe("fourth");
  });

  it("keeps the current in-memory queue when reconnecting the same server", () => {
    const { queue, persistence } = connected();
    queue.enqueue([first, second, first]);
    queue.select(2);
    queue.setMode("repeat-all");
    const current = queue.snapshot();
    saved.delete(key);
    persistence.setServer(server);
    expect(queue.snapshot()).toEqual(current);
    expect(connected().queue.value).toMatchObject(queue.value);
  });
});
