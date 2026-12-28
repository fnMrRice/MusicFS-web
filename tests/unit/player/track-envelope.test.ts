import { describe, expect, it, vi } from "vitest";
import { TrackEnvelope, type TrackFadeSchedule } from "../../../src/player/dsp/track-envelope";

const plan: TrackFadeSchedule = { startsMs: [0, 5000], endMs: 11000, durationMs: 300, positionMs: 0 };

function setup() {
  const clock = { currentTime: 2 };
  const events: [string, number, number][] = [];
  const gain = {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: (v: number, t: number) => events.push(["set", v, Math.round(t * 10000) / 10]),
    linearRampToValueAtTime: (v: number, t: number) => events.push(["ramp", v, Math.round(t * 10000) / 10]),
  };
  return { clock, gain, events, envelope: new TrackEnvelope(clock as BaseAudioContext, gain as unknown as AudioParam) };
}

describe("Web Audio track envelope", () => {
  it("schedules both sides of every boundary and the natural ending in advance", () => {
    const { clock, envelope, gain, events } = setup();
    gain.value = 0;
    envelope.interrupt(300);
    envelope.schedule(plan);
    expect(events).toEqual([
      ["set", 0, 2000], ["ramp", 1, 2300], ["set", 1, 6700], ["ramp", 0, 7000],
      ["ramp", 1, 7300], ["set", 1, 12700], ["ramp", 0, 13000],
    ]);
    clock.currentTime = 7.51;
    envelope.schedule({ ...plan, positionMs: 5500 });
    expect(gain.cancelScheduledValues).toHaveBeenCalledOnce();
    expect(events).toHaveLength(7);
  });

  it("allows extremely short consecutive tracks to reach full gain once, without overlapping ramps", () => {
    const { envelope, gain, events } = setup();
    gain.value = 0;
    envelope.interrupt(2000);
    envelope.schedule({ ...plan, startsMs: [0, 14, 27], endMs: 40, durationMs: 2000 });
    expect(events).toEqual([
      ["set", 0, 2000], ["ramp", 1, 2007], ["ramp", 0, 2014],
      ["ramp", 1, 2020.5], ["ramp", 0, 2027], ["ramp", 1, 2033.5], ["ramp", 0, 2040],
    ]);
  });

  it("reanchors on clock drift, buffering, a changed duration or a new session position", () => {
    const { clock, envelope, gain, events } = setup();
    envelope.schedule(plan);
    clock.currentTime = 7;
    events.length = 0;
    envelope.schedule({ ...plan, positionMs: 4850 });
    expect(events[0]).toEqual(["set", 0.5, 7000]);
    expect(events[1]).toEqual(["ramp", 0, 7150]);
    envelope.schedule(null);
    expect(events.at(-1)).toEqual(["set", 1, 7000]);
    const count = events.length;
    envelope.schedule(null);
    expect(events).toHaveLength(count);
    clock.currentTime = 19;
    envelope.schedule({ ...plan, positionMs: 5150 });
    expect(events[count]).toEqual(["set", 0.5, 19000]);
    expect(events[count + 1]).toEqual(["ramp", 1, 19150]);
    envelope.schedule({ ...plan, positionMs: 5150, durationMs: 600 });
    expect(events.at(-4)).toEqual(["set", 0.25, 19000]);
    expect(events.at(-2)).toEqual(["set", 1, 24250]);
    expect(gain.cancelScheduledValues).toHaveBeenCalledTimes(5);
  });

  it("hands the node to a manual fade without resetting it to full volume", () => {
    const { envelope, events } = setup();
    envelope.schedule(plan);
    events.length = 0;
    envelope.interrupt();
    envelope.schedule(null);
    expect(events).toEqual([]);
  });

  it("leaves space for a seek fade-in on the final milliseconds before a CUE boundary", () => {
    const { envelope, events, gain } = setup();
    gain.value = 0;
    envelope.interrupt(750);
    envelope.schedule({ ...plan, positionMs: 4950 });
    expect(events.slice(0, 4)).toEqual([
      ["set", 0, 2000], ["ramp", 1, 2025], ["ramp", 0, 2050], ["ramp", 1, 2350],
    ]);
  });
});
