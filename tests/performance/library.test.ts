import { describe, expect, it } from "vitest";
import { FavoritesState } from "../../src/library/favorites";
import { LibraryState } from "../../src/library/state";
import { PlaybackQueue } from "../../src/player/playback-queue";
import { track } from "../fixtures/dto";
import { musicTrack } from "../fixtures/music-catalog";

function tracks(count: number) {
  return Array.from({ length: count }, (_, i) => ({ ...track, sourceTrackId: `source-${i}` }));
}

type Sample = { elapsedMs: number; [key: string]: number };

// 每轮重建状态，排除首轮预热。逐轮检查行为，计时取中位数。
async function measure(size: number, run: (size: number) => Sample | Promise<Sample>) {
  await run(size);
  const samples: Sample[] = [];
  for (let i = 0; i < 5; ++i) samples.push(await run(size));
  samples.sort((a, b) => a.elapsedMs - b.elapsedMs);
  console.log({ scenario: run.name, size, samples: samples.length, ...samples[2] });
}

async function pagination(size: number) {
  const pageSize = 100;
  const songs = tracks(size).map(musicTrack);
  const pages = size / pageSize;
  let requests = 0;
  const state = new LibraryState(async (_provider, after) => {
    ++requests;
    const offset = Number(after);
    const items = songs.slice(offset, offset + pageSize);
    // 续页首行重复前页末行的身份，但标题已更新。
    if (offset) items[0] = { ...songs[offset - 1], title: "Updated" };
    const nextAfter = offset + pageSize < size ? String(offset + pageSize) : null;
    return { items, nextAfter, libraryRevision: "1", matchingRevision: 1 };
  });
  const start = performance.now();
  await state.select("all");
  for (let i = 1; i < pages; ++i) {
    await Promise.all(Array.from({ length: 8 }, () => state.more()));
  }
  const elapsedMs = performance.now() - start;
  const { items, error, cursor } = state.snapshot;
  expect(error).toBeNull();
  expect(cursor).toBeNull();
  expect(requests).toBe(pages);
  expect(items).toHaveLength(size - pages + 1);
  expect(items[pageSize - 1].title).toBe("Updated");
  expect(items.at(-1)).toBe(songs.at(-1));
  return { elapsedMs, requests, unique: items.length };
}

async function favorites(size: number) {
  const songs = tracks(size).map(source => ({
    ...musicTrack(source), trackId: `song-${source.sourceTrackId}`,
  }));
  const byId = new Map(songs.map(song => [song.trackId, song]));
  let inFlight = 0, peak = 0, writes = 0, notifications = 0;
  const unexpected = async (): Promise<never> => { throw new Error("Unexpected request"); };
  const state = new FavoritesState({
    page: unexpected, batch: unexpected, remove: unexpected,
    async add(id) {
      ++writes;
      peak = Math.max(peak, ++inFlight);
      await Promise.resolve();
      --inFlight;
      const song = byId.get(id)!;
      return { musicTrack: song, track: song.selectedSource, recordedAt: "2026-10-22T10:00:00Z" };
    },
  });
  state.setSession("test");
  state.subscribe(() => ++notifications);
  const start = performance.now();
  await state.setFavorites(songs, true);
  const elapsedMs = performance.now() - start;
  expect(writes).toBe(size);
  expect(peak).toBe(4);
  expect(notifications).toBeLessThanOrEqual(3);
  expect(state.value.items).toHaveLength(size);
  expect(state.value.pending).toHaveLength(0);
  expect(songs.every(song => state.has(song.trackId))).toBe(true);
  return { elapsedMs, writes, peak, notifications };
}

function shuffle(size: number) {
  const steps = 200;
  const items = tracks(size);
  let seed = 42;
  const queue = new PlaybackQueue(() => (seed = seed * 16807 % 2147483647) / 2147483647);
  queue.replace(items[0], items);
  queue.setMode("shuffle");
  queue.commitSelection();
  const start = performance.now();
  for (let step = 0; step < steps; ++step) {
    const previous = queue.value.index;
    const selected = queue.advance(1);
    if (!selected || selected === items[previous]) throw new Error("Invalid shuffle target");
    queue.commitSelection();
  }
  const elapsedMs = performance.now() - start;
  expect(queue.snapshot().history).toHaveLength(steps);
  expect(queue.value.items).toHaveLength(size);
  return { elapsedMs, steps };
}

describe("library stress", () => {
  it.each([10_000, 50_000])("merges %i rows despite repeated scroll events", size => measure(size, pagination));
  it.each([2_000, 10_000])("favorites %i selected songs", size => measure(size, favorites));
  it.each([10_000, 100_000])("advances through %i queued songs in shuffle mode", size => measure(size, shuffle));
});
