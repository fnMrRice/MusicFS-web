import { describe, expect, it } from "vitest";
import { canPlayPlaylist, playlistAudioIds } from "../../../src/api/playlist-audio";
import type { Observation, OnlineInstance } from "../../../src/api/content";

const source: OnlineInstance = {
  instanceId: "custom", name: "Fixture", platform: "custom", availability: "available",
  capabilities: [{ name: "stream.resolve", supported: true, reason: "" }],
};
const observation: Observation = {
  playlist: { externalId: "p", title: "Mix", sourceUrl: "", coverUrl: null, trackCount: 1 },
  observedAt: "", complete: true, entries: [{ position: 0, externalTrackId: "unavailable:2:99" }],
};

describe("playlist audio references", () => {
  it("treats provider-specific markers as opaque IDs elsewhere", () => {
    expect(canPlayPlaylist(source, observation)).toBe(true);
    expect(playlistAudioIds(source, observation.entries)).toEqual(["unavailable:2:99"]);
    const video = { ...source, platform: "bilibili" };
    expect(canPlayPlaylist(video, observation)).toBe(false);
    expect(playlistAudioIds(video, observation.entries)).toEqual([]);
  });

  it("requires a complete observation and an available resolver", () => {
    expect(canPlayPlaylist(source, null)).toBe(false);
    expect(canPlayPlaylist(source, { ...observation, complete: false })).toBe(false);
    expect(canPlayPlaylist(source, { ...observation, entries: [] })).toBe(false);
    expect(canPlayPlaylist({ ...source, availability: "offline" }, observation)).toBe(false);
    expect(canPlayPlaylist({ ...source, capabilities: [] }, observation)).toBe(false);
  });

  it("skips unavailable rows and deduplicates after sorting while keeping unseen IDs", () => {
    const entries = [{ position: 4, externalTrackId: "a" }, { position: 1, externalTrackId: "missing" },
      { position: 3, externalTrackId: "unseen" }, { position: 0, externalTrackId: "a" }];
    expect(playlistAudioIds(source, entries, new Set(["missing"]))).toEqual(["a", "unseen"]);
    expect(entries.map(item => item.position)).toEqual([4, 1, 3, 0]);
  });
});
