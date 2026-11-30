import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Services } from "../../src/app/services";

const saved = new Map<string, string>();
const instances: Services[] = [];
const key = "musicfs:https%3A%2F%2Fmusicfs.test%2Fapi%2Fv1:preferences";

beforeEach(() => {
  saved.clear();
  vi.stubGlobal("window", { location: { href: "https://musicfs.test/" } });
  vi.stubGlobal("document", { createElement: () => ({ canPlayType: () => "probably" }) });
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => saved.get(name) ?? null,
    setItem: (name: string, value: string) => saved.set(name, value),
  });
});
afterEach(() => {
  instances.splice(0).forEach((services) => services.clear());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function connect(address = "https://musicfs.test/") {
  window.location.href = address;
  const services = new Services({} as HTMLElement);
  instances.push(services);
  vi.spyOn(services.authApi, "ready").mockResolvedValue({ product: "MusicFS", instanceId: "fixture", serverVersion: "0.1.0", apiVersion: "1", ready: true });
  vi.spyOn(services.authApi, "restore").mockResolvedValue({ authenticated: true });
  vi.spyOn(services.content, "online").mockResolvedValue([]);
  vi.spyOn(services.libraryApi, "providers").mockResolvedValue([]);
  vi.spyOn(services, "reloadPlaylists").mockResolvedValue(undefined);
  await services.connect();
  expect(services.auth.value.session?.authenticated).toBe(true);
  return services;
}

describe.each(["lyricsPinned", "queuePinned"] as const)("persisted %s preference", (field) => {
  it.each([undefined, "true", 1, null])("uses an unpinned panel for %j", async value => {
    saved.set(key, JSON.stringify({ [field]: value }));
    expect((await connect()).preferences.value[field]).toBe(false);
  });

  it("retains the other panel, mute state and display options across reconnects", async () => {
    const other = field === "lyricsPinned" ? "queuePinned" : "lyricsPinned";
    const first = await connect();
    first.preference({ volume: 0.32, [other]: true, mine: false, theme: "light", accent: "tianyi" });
    first.toggleMute();
    const preserved = { [other]: true, mine: false, theme: "light", accent: "tianyi" };
    for (const pinned of [true, false]) {
      first.preference({ [field]: pinned });
      expect(JSON.parse(saved.get(key)!)).toMatchObject({ ...preserved, [field]: pinned });
      expect((await connect()).preferences.value).toMatchObject({
        ...preserved, [field]: pinned, volume: 0, lastVolume: 0.32,
      });
    }
  });

  it("scopes the panel to the server address", async () => {
    (await connect()).preference({ [field]: true });
    expect((await connect("https://other.test/")).preferences.value[field]).toBe(false);
    expect((await connect()).preferences.value[field]).toBe(true);
  });
});
