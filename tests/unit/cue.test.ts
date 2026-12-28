import { describe, expect, it, vi } from "vitest";
import { albumDiscError, isAlbumDiscs, type AlbumDisc } from "../../src/api/album-discs";
import { cueDuration, isCueRange, MAX_CUE_FRAMES, type CueRange } from "../../src/api/cue";
import { ApiError } from "../../src/api/client";
import type { Playback } from "../../src/api/types";
import { PlayerController } from "../../src/player/controller";
import { sameSource } from "../../src/player/queue-identity";
import { indexRecordings } from "../../src/features/works/packages/disc-recordings";
import { packageFixture } from "../fixtures/work-packages";
import { playback, track } from "../fixtures/dto";

const intro = { startFrames: 0, endFrames: 751 };
const finale = { startFrames: 751 };
function disc(number: number, cue?: CueRange): AlbumDisc {
  return { number, tracks: [{ number: 1, title: "片段", composer: "", source: "WAV/01.wav", cue }] };
}

describe("CUE frame ranges", () => {
  it("bounds integer frames to one day and requires an audio path", () => {
    for (const value of [null, false, {}, [], { endFrames: 75 }, { startFrames: -1 }, { startFrames: 2.5 },
      { startFrames: 0, endFrames: null }, { startFrames: 0, endFrames: 0 }, { startFrames: 5, endFrames: 4 },
      { startFrames: 0, endFrames: MAX_CUE_FRAMES + 1 }, { startFrames: MAX_CUE_FRAMES }])
      expect(isCueRange(value)).toBe(false);
    expect(isCueRange({ startFrames: MAX_CUE_FRAMES - 1, endFrames: MAX_CUE_FRAMES })).toBe(true);
    for (const source of [undefined, ""])
      expect(isAlbumDiscs([{ number: 1, tracks: [{ ...disc(1, intro).tracks[0], source }] }])).toBe(false);
  });

  it("accepts adjacent and separated ranges in any order but rejects overlaps and whole-file duplicates", () => {
    const album = [disc(2, finale), disc(1, intro)];
    expect(isAlbumDiscs(album)).toBe(true);
    expect(album[0].number).toBe(2);
    expect(isAlbumDiscs([disc(1, intro), disc(2, { startFrames: 800 })])).toBe(true);
    expect(albumDiscError([disc(1, intro), disc(2, { startFrames: 750 })])).toEqual({ reason: "overlap", disc: 2, track: 1 });
    expect(isAlbumDiscs([disc(1, { startFrames: 0 }), disc(2, finale)])).toBe(false);
    expect(isAlbumDiscs([disc(1), disc(2, finale)])).toBe(false);
    expect(isAlbumDiscs([disc(1, intro), disc(2)])).toBe(false);
  });

  it("matches all segments to one encoding and computes each duration independently", () => {
    const album = [disc(1, intro), disc(2, finale)];
    const files = packageFixture().nodes.filter(node => node.name === "01.mp3");
    const find = indexRecordings(album, files);
    const [a, b] = album.map(item => find(item).rows[0].choices[0].track);
    expect(a).toMatchObject({ title: "片段", cue: intro, durationMs: 10014 });
    expect(b).toMatchObject({ cue: finale, durationMs: 19987, sourceTrackId: a.sourceTrackId });
    expect(sameSource(a, b)).toBe(false);
    expect(sameSource(a, { ...a })).toBe(true);
    expect(sameSource(a, files[0].track)).toBe(false);
    expect(cueDuration(finale, null)).toBeNull();
    expect(cueDuration(intro, null)).toBe(10014);
  });
});

const descriptor: Playback = { ...playback(), cue: intro, deliveryMode: "processed", seekMode: "timeRestart",
  seekableRange: { startMs: 0, endMs: 10014 } };
function player(value: Playback) {
  const api = { create: vi.fn().mockResolvedValue(value), close: vi.fn().mockResolvedValue(undefined),
    control: vi.fn().mockResolvedValue(playback("untrimmed")), outputProfile: vi.fn() };
  const factory = vi.fn(() => ({ play: vi.fn().mockResolvedValue(undefined), pause: vi.fn(), destroy: vi.fn(),
    seek: vi.fn(), seconds: 0, seekable: [] }));
  const resolve = vi.fn();
  const controller = new PlayerController(api, factory, { htmlAudio: true, formats: [] }, undefined, resolve);
  return { api, factory, controller, resolve };
}

describe("CUE playback never falls back to an entire file", () => {
  it.each<Partial<Playback>>([{ cue: undefined }, { cue: finale }, { sourceTrackId: "other" },
    { deliveryMode: "direct" }, { deliveryMode: "proxy" }, { seekMode: "none" },
    { seekMode: "byteRange" }, { seekableRange: null }])("rejects a mismatched descriptor %j", async patch => {
    const { api, factory, controller } = player({ ...descriptor, ...patch });
    await controller.select({ ...track, cue: intro });
    expect(controller.state.phase).toBe("error");
    expect(factory).not.toHaveBeenCalled();
    expect(api.close).toHaveBeenCalledWith(descriptor.sessionId);
  });

  it("pins the actual source, retries with the original cue and refuses a seek that drops the range", async () => {
    const { api, factory, controller, resolve } = player(descriptor);
    api.create.mockRejectedValueOnce(new ApiError("TIMEOUT", "Unknown outcome"));
    await controller.select({ ...track, cue: intro, playbackSelection: { trackId: "disc", forcedSourceTrackId: null } });
    expect(resolve).not.toHaveBeenCalled();
    expect(api.create.mock.calls).toHaveLength(2);
    expect(api.create.mock.calls[1]).toEqual(api.create.mock.calls[0]);
    expect(api.create.mock.calls[1][5]).toEqual({ trackId: "disc", forcedSourceTrackId: track.sourceTrackId, cue: intro });
    await controller.seek(1000);
    await vi.waitFor(() => expect(controller.state.phase).toBe("error"));
    expect(factory).toHaveBeenCalledOnce();
    expect(api.close).toHaveBeenCalledOnce();
  });
});
