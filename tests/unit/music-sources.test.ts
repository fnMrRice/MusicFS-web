import { instanceIds } from "../fixtures/plugins";
import { describe, expect, it } from "vitest";
import { directoryProfile, directorySourceUnavailable, isDirectorySource, musicSources } from "../../src/components/music-sources";
import { localPlugin, neteasePlugin } from "../fixtures/plugins";
import type { OnlineInstance } from "../../src/api/content";
import type { Provider } from "../../src/api/types";

describe("Unified music sources", () => {
  it("shows directory management only for the declared capability", () => {
    expect(isDirectorySource({ ...localPlugin, id: "example.directory" })).toBe(true);
    expect(isDirectorySource({ ...neteasePlugin, id: localPlugin.id })).toBe(false);
  });
  it("combines content ownership and the directory capability before enabling CD management", () => {
    const plugin = { ...localPlugin, id: "example.rips", type: ["music-source", "content-type"] };
    expect(directoryProfile({ ...plugin, features: [] }, plugin.id)).toBeNull();
    expect(directoryProfile(plugin, plugin.id)).toMatchObject({ cdRips: true, scanOnSave: false });
    expect(directoryProfile(plugin, "another.owner")).toMatchObject({ cdRips: false, scanOnSave: true });
    expect(directoryProfile(plugin)).toMatchObject({ cdRips: false, scanOnSave: false });
  });
  it("only uses reader-directories for hints and never infers it from the plugin ID", () => {
    expect(directoryProfile({ ...localPlugin, id: "example.directory" })).toMatchObject({
      cdRips: false, rootsLabel: "资源位置", emptyNotice: expect.stringContaining("可读目录"),
    });
    expect(directoryProfile({ ...localPlugin, features: ["directory-source"] })).toMatchObject({
      rootsLabel: "允许访问的目录", emptyNotice: null,
    });
    expect(directoryProfile({ ...localPlugin, features: ["reader-directories"] })).toBeNull();
  });
  it("blocks configuration when plugin permissions or enablement contradict instance readiness", () => {
    const plugin = { ...localPlugin, id: "example.rips" };
    const instance = { instanceId: "two", name: "Rips", runtimeState: "ready", reason: null };
    const item = { plugin, instances: [instance], version: "1", supportsMultipleInstances: true };
    const profile = directoryProfile(plugin, plugin.id)!;
    expect(directorySourceUnavailable(item, instance, profile)).toBeNull();
    expect(directorySourceUnavailable({ ...item, configuredEnabled: false }, instance, profile)).toBeTruthy();
    expect(directorySourceUnavailable({ ...item, missingPermissions: [{ permission: "resource.directory.list", providers: [] }] },
      instance, profile)).toContain("resource.directory.list");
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
