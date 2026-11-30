import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreferencesStore } from "../../src/app/preferences";
import { defaultFadeSettings } from "../../src/player/playback-transitions";

const key = "musicfs:server:preferences";
const saved = new Map<string, string>();

beforeEach(() => {
  saved.clear();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => saved.get(name) ?? null,
    setItem: (name: string, value: string) => saved.set(name, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("playback and display preferences", () => {
  it("imports only the matching instance’s old admin settings and preserves newer edits", () => {
    const prefs = new PreferencesStore();
    saved.set("musicfs:another:admin:preferences", JSON.stringify({ theme: "dark" }));
    saved.set("musicfs:current:listener:preferences", JSON.stringify({ theme: "dark" }));
    prefs.load("server", "current");
    expect(prefs.value.theme).toBe("system");
    saved.set("musicfs:current:admin:preferences", JSON.stringify({ theme: "light", queuePinned: true }));
    prefs.load("server", "current");
    expect(prefs.value).toMatchObject({ theme: "light", queuePinned: true });
    prefs.update({ theme: "dark" });
    prefs.load("server", "current");
    expect(prefs.value.theme).toBe("dark");
  });

  it("uses current fade settings and defaults when only obsolete fields remain", () => {
    const prefs = new PreferencesStore();
    saved.set(key, JSON.stringify({ fadeEnabled: false, fadeDurationMs: 900, theme: "dark" }));
    prefs.load("server");
    expect(prefs.value).toMatchObject({ fades: defaultFadeSettings, theme: "dark" });
    const fades = { enabled: false, trackMs: 0, pauseMs: 200, seekMs: 1400 };
    prefs.update({ fades });
    prefs.load("server");
    expect(prefs.value.fades).toEqual(fades);
    expect(JSON.parse(saved.get(key)!)).not.toHaveProperty("fadeDurationMs");
  });

  it("persists volume, recommendation order and account settings in their own scopes", () => {
    const prefs = new PreferencesStore();
    prefs.load("server");
    prefs.update({ volume: 0.4, collapsedRecommendations: ["one"] });
    expect(saved.has(key)).toBe(false);
    prefs.update({ theme: "light" });
    const general = JSON.parse(saved.get(key)!);
    expect(general.theme).toBe("light");
    for (const field of ["volume", "lastVolume", "collapsedRecommendations", "recommendationOrder"])
      expect(general).not.toHaveProperty(field);
    prefs.reset();
    prefs.load("another-server");
    expect(prefs.value).toMatchObject({ volume: 0.4, theme: "system", collapsedRecommendations: ["one"] });
    prefs.load("server");
    expect(prefs.value).toMatchObject({ volume: 0.4, theme: "light", collapsedRecommendations: ["one"] });
  });
});
