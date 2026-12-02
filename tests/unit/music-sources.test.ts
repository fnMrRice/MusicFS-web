import { instanceIds } from "../fixtures/plugins";
import { describe, expect, it } from "vitest";
import { isDirectorySource, musicSources } from "../../src/components/music-sources";
import { localPlugin, neteasePlugin } from "../fixtures/plugins";
import type { OnlineInstance } from "../../src/api/content";
import type { Provider } from "../../src/api/types";

describe("Unified music sources", () => {
  it("shows directory management only for the declared capability", () => {
    expect(isDirectorySource({ ...localPlugin, id: "example.directory" })).toBe(true);
    expect(isDirectorySource({ ...neteasePlugin, id: localPlugin.id })).toBe(false);
  });
  it("uses type declarations, merges instance identities, and keeps unknown metadata visible", () => {
    const provider: Provider = { id: instanceIds.local, name: "Private alias", availability: "available", capabilities: [],
      plugin: { id: "arbitrary.plugin", name: { common: "Folder music" }, description: { common: "Folder music" }, type: ["music-source"], execution: "native" as const, permission: { provides: [], requires: [] }, features: ["music-source"] } };
    const online: OnlineInstance = { ...provider, instanceId: instanceIds.custom, platform: "arbitrary", capabilities: [] };
    const sources = musicSources([
      provider, { ...provider, id: instanceIds.custom },
      { ...provider, id: instanceIds.ffmpeg, plugin: { ...provider.plugin!, type: ["audio-codec"], features: ["music-source"] } },
      { ...provider, id: instanceIds.unknown, plugin: undefined },
    ], [online]);
    expect(sources.map((source) => source.id)).toEqual([instanceIds.local, instanceIds.custom, instanceIds.unknown]);
    expect(sources[1].online).toBe(online);
    expect(sources[1].provider).toBeUndefined();
  });
});
