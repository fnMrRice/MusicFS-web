import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cueDuration, isCueNext, type CueRange } from "../../../src/api/cue";
import type { Playback, SourceTrack } from "../../../src/api/types";
import type { PlaybackApi } from "../../../src/api/playback";
import { Services } from "../../../src/app/services";
import type { MediaObservation } from "../../../src/player/audio-adapter";
import { PlayerController } from "../../../src/player/controller";
import { CueSequence } from "../../../src/player/cue-sequence";
import { PlaybackQueue } from "../../../src/player/playback-queue";
import { deferred, playback, track } from "../../fixtures/dto";

const segment = (startFrames: number, endFrames?: number): SourceTrack => {
  const cue = { startFrames, endFrames };
  return { ...track, title: String(startFrames), cue, durationMs: cueDuration(cue, track.durationMs) };
};
const a = segment(75, 600), b = segment(600, 1350), c = segment(1350);
const other = { ...track, sourceTrackId: "other" };
const settle = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

function setup() {
  const services = new Services({} as HTMLElement);
  const events: ((event: MediaObservation) => void)[] = [];
  const audio = { seconds: 0, seekable: [], destroy: vi.fn(), pause: vi.fn(), seek: vi.fn(),
    scheduleTrackFades: vi.fn(), cancelFade: vi.fn(),
    play: vi.fn().mockResolvedValue(undefined), fadeIn: vi.fn(), fadeOut: vi.fn().mockResolvedValue(undefined) };
  const factory = vi.fn((_url: string, listener: (event: MediaObservation) => void) => {
    events.push(listener);
    audio.seconds = 0;
    return audio;
  });
  const event = (type: MediaObservation["type"], seconds: number) => {
    audio.seconds = seconds;
    events.at(-1)!({ type, seconds, paused: type === "ended" || type === "pause" });
  };
  let current: Playback;
  let revision = 0;
  const api = {
    close: vi.fn().mockResolvedValue(undefined), outputProfile: vi.fn(),
    create: vi.fn<PlaybackApi["create"]>(async (sourceTrackId, _cap, _prefs, _key, _signal, selection) => {
      const { cue, cueNext } = selection!;
      const last = cueNext?.at(-1) ?? cue;
      const total = cue ? cueDuration({ startFrames: cue.startFrames, endFrames: last?.endFrames }, 30000)! : 30000;
      current = { ...playback(String(++revision)), sourceTrackId, sessionId: String(revision), cue, cueNext,
        deliveryMode: "processed", seekMode: "timeRestart", seekableRange: { startMs: 0, endMs: total } };
      return current;
    }),
    control: vi.fn<PlaybackApi["control"]>(async (_session, _type, _attempt, positionOriginMs) =>
      ({ ...current, attemptId: String(++revision), positionOriginMs })),
  };
  const player = new PlayerController(api, factory, { htmlAudio: true, formats: [] }, undefined, undefined, services.queue);
  player.onChange = services.player.onChange;
  player.onSelectionCancelled = services.player.onSelectionCancelled;
  services.player = player;
  player.setTransitions({ enabled: true, trackMs: 300, seekMs: 0, pauseMs: 0 });
  const start = async (items = [a, b, c], index = 0) => {
    services.play(items[index], items);
    await settle();
    event("playing", 0);
  };
  return { services, player, api, start, queue: services.queue, events, event, audio, factory };
}

beforeEach(() => vi.stubGlobal("document", { createElement: () => ({ canPlayType: () => "probably" }) }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("CUE sequence planning", () => {
  it("takes at most 998 contiguous followers and never wraps past the queue end", () => {
    const queue = new PlaybackQueue();
    const items = Array.from({ length: 1001 }, (_, index) => segment(index, index + 1));
    queue.replace(items[0], items);
    queue.commitSelection();
    const next = CueSequence.plan(queue, items[0])!.next;
    expect(next).toHaveLength(998);
    expect(isCueNext(items[0].cue, next)).toBe(true);
    expect(isCueNext(items[0].cue, [...next, items[999].cue])).toBe(false);
    queue.setMode("repeat-all");
    queue.replace(b, [c, a, b]);
    queue.commitSelection();
    expect(CueSequence.plan(queue, b)).toBeUndefined();
  });

  it("rejects gaps, overlaps, invalid tails, changed sources and playback orders", () => {
    for (const invalid of [null, [], [a.cue], [c.cue], [b.cue, segment(1351).cue], [b.cue, c.cue, a.cue]])
      expect(isCueNext(a.cue, invalid)).toBe(false);
    expect(isCueNext(undefined, [b.cue])).toBe(false);
    expect(isCueNext({ startFrames: -1, endFrames: 600 }, [b.cue])).toBe(false);
    for (const next of [other, segment(599), segment(601), { ...b, sourceTrackId: "alternate" }]) {
      const queue = new PlaybackQueue();
      queue.replace(a, [a, next, c]);
      queue.commitSelection();
      expect(CueSequence.plan(queue, a)).toBeUndefined();
    }
    for (const mode of ["shuffle", "repeat-one"] as const) {
      const queue = new PlaybackQueue();
      queue.setMode(mode);
      queue.replace(a, [a, b, c]);
      queue.commitSelection();
      expect(CueSequence.plan(queue, a)).toBeUndefined();
    }
  });
});

describe("one audio stream, individual CUE tracks", () => {
  it.each(["sequence", "repeat-all"] as const)("keeps one envelope and rounds boundaries only once in %s", async mode => {
    const s = setup();
    s.services.setPlaybackMode(mode);
    const tracks = [segment(100, 101), segment(101, 102), segment(102, 1075), other];
    await s.start(tracks);
    expect(s.api.create.mock.calls[0][5]).toMatchObject({ cue: tracks[0].cue, cueNext: [tracks[1].cue, tracks[2].cue] });
    expect(s.player.state.track?.durationMs).toBe(14);
    expect(s.audio.scheduleTrackFades).toHaveBeenLastCalledWith({
      startsMs: [0, 14, 27], endMs: 13000, positionMs: 0, durationMs: 300,
    });
    s.event("timeupdate", 0.013);
    expect(s.queue.value.index).toBe(0);
    s.event("timeupdate", 0.014);
    expect(s.queue.snapshot().index).toBe(1);
    expect(s.player.state).toMatchObject({ positionMs: 0, track: { cue: tracks[1].cue, durationMs: 13 } });
    s.event("timeupdate", 0.027);
    expect(s.services.currentTrack.value?.cue).toEqual(tracks[2].cue);
    expect(s.player.state).toMatchObject({ positionMs: 0, track: { durationMs: 12973 } });
    expect(s.queue.value.index).toBe(2);
    expect(s.audio.fadeOut).not.toHaveBeenCalled();
    expect(s.audio.fadeIn).toHaveBeenCalledOnce();
    expect(s.audio.destroy).not.toHaveBeenCalled();
    expect(s.api.create).toHaveBeenCalledOnce();
    expect(s.factory).toHaveBeenCalledOnce();
    s.event("ended", 13);
    await settle();
    expect(s.queue.value.index).toBe(3);
    expect(s.player.state.track?.sourceTrackId).toBe("other");
    s.player.stop();
  });

  it("waits for the cross-file fade, caps it at the CUE boundary and ignores late events", async () => {
    const s = setup(), fade = deferred<void>();
    await s.start([a, b, other]);
    s.event("timeupdate", 6.5);
    s.audio.seconds = 6.875;
    s.audio.fadeOut.mockReturnValueOnce(fade.promise);
    s.services.playQueueIndex(2);
    expect(s.audio.fadeOut).toHaveBeenCalledExactlyOnceWith(125);
    s.event("timeupdate", 7.1);
    s.event("pause", 17);
    s.event("ended", 17);
    await settle();
    expect(s.api.create).toHaveBeenCalledOnce();
    expect(s.queue.snapshot().index).toBe(0);
    expect(s.queue.value.index).toBe(2);
    expect(s.player.state.track?.cue).toEqual(a.cue);
    fade.resolve();
    await settle();
    expect(s.queue.snapshot().index).toBe(2);
    expect(s.player.state.track?.sourceTrackId).toBe("other");
    expect(s.audio.fadeIn).toHaveBeenCalledTimes(2);
    expect(s.audio.play).toHaveBeenCalledTimes(2);
    s.player.stop();
  });

  it("restores the CUE queue and the session clock after cancelling a cross-file fade by seeking", async () => {
    const s = setup(), fade = deferred<void>();
    await s.start([a, b, c, other]);
    s.event("timeupdate", 8.5);
    s.audio.fadeOut.mockReturnValueOnce(fade.promise);
    s.services.playQueueIndex(3);
    await s.player.seek(2000);
    fade.resolve();
    await settle();
    expect(s.api.create).toHaveBeenCalledOnce();
    expect(s.api.control.mock.calls[0][3]).toBe(9000);
    expect(s.queue.snapshot().index).toBe(1);
    s.event("playing", 0);
    expect(s.audio.scheduleTrackFades).toHaveBeenLastCalledWith({
      startsMs: [0, 7000, 17000], endMs: 29000, positionMs: 9000, durationMs: 300,
    });
    s.event("waiting", 1);
    expect(s.audio.scheduleTrackFades).toHaveBeenLastCalledWith(null);
    s.event("playing", 1.05);
    expect(s.audio.scheduleTrackFades).toHaveBeenLastCalledWith(expect.objectContaining({ positionMs: 10050 }));
    s.player.stop();
  });

  it.each([{ enabled: false, trackMs: 300 }, { enabled: true, trackMs: 0 }])("disables both kinds of boundaries with %j", async option => {
    const s = setup();
    await s.start([a, b, other]);
    s.player.setTransitions({ ...option, pauseMs: 0, seekMs: 0 });
    expect(s.audio.scheduleTrackFades).toHaveBeenLastCalledWith(null);
    s.event("timeupdate", 7.1);
    expect(s.queue.snapshot().index).toBe(1);
    s.services.next(1);
    await settle();
    expect(s.audio.fadeOut).not.toHaveBeenCalled();
    expect(s.audio.fadeIn).toHaveBeenCalledOnce();
    expect(s.api.create).toHaveBeenCalledTimes(2);
    s.player.stop();
  });

  it("advances once past all short segments when the final time updates are missing", async () => {
    const s = setup();
    await s.start([segment(0, 1), segment(1, 2), segment(2, 3), other]);
    s.event("ended", 0);
    await settle();
    expect(s.queue.value.index).toBe(3);
    expect(s.player.state.track?.sourceTrackId).toBe("other");
    expect(s.api.create).toHaveBeenCalledTimes(2);
    s.player.stop();
  });

  it("replans an edited suffix and clamps the resumed position to the current segment", async () => {
    const third = segment(1350, 1800), fourth = segment(1800);
    const s = setup();
    await s.start([a, b, third, fourth]);
    s.event("timeupdate", 6.9999);
    const before = s.queue.snapshot();
    s.queue.restore({ ...before, items: before.items.slice(0, 3) });
    await settle();
    expect(s.api.create.mock.calls[1][5]?.cueNext).toEqual([b.cue, third.cue]);
    expect(s.api.control.mock.calls[0][3]).toBe(6999);
    expect(s.player.state.positionMs).toBe(6999);
    s.event("timeupdate", 0.010);
    expect(s.queue.snapshot().index).toBe(1);
    expect(s.player.state.positionMs).toBe(9);
    expect(s.api.create).toHaveBeenCalledTimes(2);
    s.player.stop();
  });

  it("keeps recovery inside the current segment after rounding fractional milliseconds", async () => {
    const s = setup();
    await s.start();
    s.event("error", 16.9999);
    await settle();
    expect(s.api.control.mock.calls[0][3]).toBe(16999);
    expect(s.player.state.positionMs).toBe(9999);
    expect(s.player.state.track?.cue).toEqual(b.cue);
    s.player.stop();
  });

  it("maps seeks and recovery to session time, including after several boundaries in one update", async () => {
    const s = setup();
    await s.start();
    s.event("timeupdate", 18.25);
    expect(s.queue.snapshot().index).toBe(2);
    expect(s.player.state.positionMs).toBe(1250);
    await s.player.seek(14000);
    expect(s.api.control).not.toHaveBeenCalled();
    await s.player.seek(2000);
    await settle();
    expect(s.api.control.mock.calls[0].slice(1, 4)).toEqual(["seek", "1", 19000]);
    expect(s.player.state.positionMs).toBe(2000);
    s.event("playing", 0);
    s.event("error", 1.5);
    await settle();
    expect(s.api.control.mock.calls[1].slice(1, 4)).toEqual(["recover", "2", 20500]);
    s.event("playing", 0);
    expect(s.audio.scheduleTrackFades).toHaveBeenLastCalledWith(expect.objectContaining({ positionMs: 20500 }));
    expect(s.player.state.positionMs).toBe(3500);
    expect(s.queue.snapshot().index).toBe(2);
    expect(s.api.create).toHaveBeenCalledOnce();
    s.player.stop();
  });

  it("honors manual navigation and ignores events from the detached stream", async () => {
    const s = setup();
    await s.start();
    s.services.next(1);
    await settle();
    expect(s.audio.fadeOut).toHaveBeenCalledExactlyOnceWith(300);
    expect(s.audio.fadeIn).toHaveBeenCalledTimes(2);
    s.events[0]({ type: "ended", seconds: 29, paused: true });
    await settle();
    expect(s.api.create.mock.calls[1][5]).toMatchObject({ cue: b.cue, cueNext: [c.cue] });
    expect(s.queue.snapshot().index).toBe(1);
    s.services.next(-1);
    await settle();
    expect(s.api.create.mock.calls[2][5]?.cue).toEqual(a.cue);
    s.player.stop();
  });

  it("reschedules from the same media clock after a pause or duration change", async () => {
    const s = setup();
    await s.start();
    s.event("timeupdate", 6.875);
    s.player.toggle();
    expect(s.audio.scheduleTrackFades).toHaveBeenLastCalledWith(null);
    s.player.toggle();
    s.event("playing", 6.875);
    s.player.setTransitions({ enabled: true, trackMs: 600, pauseMs: 0, seekMs: 0 });
    expect(s.audio.scheduleTrackFades).toHaveBeenLastCalledWith({
      startsMs: [0, 7000, 17000], endMs: 29000, positionMs: 6875, durationMs: 600,
    });
    expect(s.api.create).toHaveBeenCalledOnce();
    s.player.stop();
  });

  it.each(["repeat-one", "shuffle", "priority"] as const)("detaches an invalid suffix and keeps the current position for %s", async action => {
    const s = setup();
    await s.start();
    s.event("timeupdate", 9.5);
    s.services.enqueue([other]);
    expect(s.api.create).toHaveBeenCalledOnce();
    if (action === "priority") s.services.playNext([other]);
    else s.services.setPlaybackMode(action);
    await settle();
    expect(s.api.create.mock.calls[1][5]?.cue).toEqual(b.cue);
    expect(s.api.create.mock.calls[1][5]?.cueNext).toBeUndefined();
    expect(s.api.control.mock.calls[0][3]).toBe(2500);
    expect(s.player.state.positionMs).toBe(2500);
    expect(s.factory).toHaveBeenCalledTimes(2);
    s.events[0]({ type: "timeupdate", seconds: 22, paused: false });
    expect(s.queue.value.items[s.queue.value.index].cue).toEqual(b.cue);
    if (action === "priority") {
      s.event("ended", 7.5);
      await settle();
      expect(s.player.state.track?.sourceTrackId).toBe("other");
    }
    s.player.stop();
  });

  it("retains a paused seek target if the pending seek is overtaken by a mode change", async () => {
    const s = setup();
    const pending = deferred<Playback>();
    await s.start();
    s.event("timeupdate", 9);
    s.player.toggle();
    s.api.control.mockReturnValueOnce(pending.promise);
    await s.player.seek(3500);
    s.services.setPlaybackMode("shuffle");
    await settle();
    pending.resolve(playback("late"));
    await settle();
    expect(s.api.control.mock.calls.map(call => call[3])).toEqual([10500, 3500]);
    expect(s.player.state).toMatchObject({ phase: "paused", positionMs: 3500, track: { cue: b.cue } });
    expect(s.audio.play).toHaveBeenCalledOnce();
    s.player.stop();
  });

  it("restarts only the current track when shuffling changes the suffix and never replays the old one", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const s = setup();
    await s.start();
    s.event("timeupdate", 2.5);
    s.services.shuffleQueue();
    await settle();
    expect(s.queue.value.items.map(item => item.cue)).toEqual([b.cue, c.cue, a.cue]);
    expect(s.queue.snapshot().index).toBe(2);
    expect(s.api.control.mock.calls[0][3]).toBe(2500);
    s.events[0]({ type: "ended", seconds: 29, paused: true });
    await settle();
    expect(s.player.state.track?.cue).toEqual(a.cue);
    expect(s.api.create).toHaveBeenCalledTimes(2);
    s.player.stop();
  });

  it("closes a late combined session without attaching it after the queue mode changes", async () => {
    const s = setup();
    const stale = deferred<Playback>();
    s.api.create.mockReturnValueOnce(stale.promise);
    s.services.play(a, [a, b, c]);
    s.services.setPlaybackMode("repeat-one");
    await settle();
    stale.resolve({ ...playback("late"), sessionId: "stale" });
    await settle();
    expect(s.api.close).toHaveBeenCalledWith("stale");
    expect(s.factory).toHaveBeenCalledOnce();
    expect(s.player.state.playback?.cueNext).toBeUndefined();
    s.player.stop();
  });

  it.each(["seek", "recover"])("refuses a changed cueNext echo during %s", async action => {
    const s = setup();
    await s.start();
    s.event("timeupdate", 8);
    s.api.control.mockResolvedValueOnce({ ...s.player.state.playback!, attemptId: "wrong",
      positionOriginMs: 8000, cueNext: [b.cue!] });
    if (action === "seek") await s.player.seek(1000);
    else s.event("error", 8);
    await settle();
    expect(s.player.state.phase).toBe("error");
    expect(s.factory).toHaveBeenCalledOnce();
    expect(s.api.close).toHaveBeenCalledWith("1");
    s.player.stop();
  });

  it.each<{ cueNext?: CueRange[] }>([
    {}, { cueNext: [] }, { cueNext: [b.cue!] }, { cueNext: [c.cue!, b.cue!] },
    { cueNext: [b.cue!, { startFrames: 1350, endFrames: 1500 }] },
  ])("rejects a different cueNext echo %j", async ({ cueNext }) => {
    const s = setup();
    s.api.create.mockResolvedValueOnce({ ...playback(), cue: a.cue, cueNext, deliveryMode: "processed", seekMode: "timeRestart" });
    s.services.play(a, [a, b, c]);
    await settle();
    expect(s.player.state.phase).toBe("error");
    expect(s.factory).not.toHaveBeenCalled();
    expect(s.api.close).toHaveBeenCalledOnce();
    s.player.stop();
  });
});
