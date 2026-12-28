import { frameMs, isCueRange, MAX_CUE_NEXT, sameCue, type CueRange } from "../api/cue";
import type { Playback, SourceTrack } from "../api/types";
import type { PlaybackQueue } from "./playback-queue";
import { sameSource } from "./queue-identity";
import type { PlayerState } from "./state";

/** 只有同一来源、严格相接的队列项才共享会话。原始队列仍按单曲保存和导航。 */
export class CueSequence {
  private index = 0;
  private offsets: number[];
  private unsubscribe?: () => void;

  private constructor(private queue: PlaybackQueue, readonly first: SourceTrack, readonly next: CueRange[]) {
    // 每个分界只从首曲起点换算一次，避免逐曲取整的误差累积。
    this.offsets = [0, ...next.map(cue => Math.ceil(frameMs(cue.startFrames - first.cue!.startFrames)))];
  }

  static plan(queue: PlaybackQueue | undefined, first: SourceTrack): CueSequence | undefined {
    if (!queue || !queue.followsOrder || !first.cue?.endFrames || !isCueRange(first.cue)) return;
    const { items, index } = queue.value;
    if (!sameSource(items[index], first)) return;
    let end: number | undefined = first.cue.endFrames;
    const next: CueRange[] = [];
    for (let i = index + 1; i < items.length && next.length < MAX_CUE_NEXT; i++) {
      const { sourceTrackId, availability, cue } = items[i];
      if (sourceTrackId !== first.sourceTrackId || availability !== "available" ||
          !isCueRange(cue) || cue.startFrames !== end) break;
      next.push(cue);
      end = cue.endFrames;
    }
    if (next.length) return new CueSequence(queue, first, next);
  }

  get offset() { return this.offsets[this.index]; }
  get startsMs(): readonly number[] { return this.offsets; }
  get current() { return this.queue.value.items[this.queue.value.index]; }
  get hasNext() { return this.index < this.next.length; }
  duration(totalMs: number) { return (this.offsets[this.index + 1] ?? totalMs) - this.offset; }

  /** 用户改队列时，仅在未播放的连续部分失效时才重建当前曲目的会话。 */
  watch(invalidated: () => void, removed: () => void) {
    this.unsubscribe = this.queue.subscribe(() => {
      if (this.queue.selectionPending) return;
      const { index, items } = this.queue.value;
      const matches = (item: SourceTrack | undefined, range: CueRange) =>
        item?.sourceTrackId === this.first.sourceTrackId && item.availability === "available" && sameCue(item.cue, range);
      if (!matches(items[index], this.index ? this.next[this.index - 1] : this.first.cue!)) return removed();
      if (!this.hasNext) return;
      if (!this.queue.followsOrder) return invalidated();
      for (let i = this.index; i < this.next.length; i++) {
        if (!matches(items[index + 1 + i - this.index], this.next[i])) return invalidated();
      }
    });
  }

  dispose() { this.unsubscribe?.(); }

  /** 一次时间更新可能跨过多个短曲，只需持久化最后到达的索引。 */
  update(state: PlayerState, positionMs: number, totalMs: number) {
    const before = this.index;
    while (this.hasNext && positionMs >= this.offsets[this.index + 1]) this.index++;
    if (this.index !== before) {
      this.queue.select(this.queue.value.index + this.index - before);
      this.queue.commitSelection();
    }
    const durationMs = this.duration(totalMs);
    if (state.track?.cue !== this.current.cue || state.track?.durationMs !== durationMs)
      state.track = { ...this.current, durationMs };
    state.positionMs = Math.max(0, Math.min(durationMs, positionMs - this.offset));
  }

  matches(next: CueRange[] | undefined, totalMs: number) {
    return !!next && next.length === this.next.length && totalMs > this.offsets[this.next.length] &&
      this.next.every((cue, i) => sameCue(cue, next[i]));
  }
}

/** 协议只接受整数毫秒，接近曲尾时取整不得越过半开区间。 */
export function sessionPosition(playback: Playback, sequence: CueSequence | undefined, localMs: number) {
  if (!playback.cue || !playback.seekableRange) return localMs;
  const total = playback.seekableRange.endMs;
  const duration = sequence?.duration(total) ?? total;
  return (sequence?.offset ?? 0) + Math.max(0, Math.min(Math.round(localMs), duration - 1));
}

export function matchesCuePlayback(track: SourceTrack, sequence: CueSequence | undefined, playback: Playback) {
  const first = sequence?.first ?? track;
  if (!sameCue(first.cue, playback.cue)) return false;
  if (!first.cue) return playback.cueNext === undefined;
  const total = playback.seekableRange?.endMs;
  if (first.sourceTrackId !== playback.sourceTrackId || playback.deliveryMode !== "processed" ||
      playback.seekMode !== "timeRestart" || playback.seekableRange?.startMs !== 0 || !total || total <= 0) return false;
  const last = sequence?.next.at(-1) ?? first.cue;
  if (last.endFrames !== undefined && total !== Math.ceil(frameMs(last.endFrames - first.cue.startFrames))) return false;
  const offset = sequence?.offset ?? 0;
  if (playback.positionOriginMs < offset || playback.positionOriginMs >= offset + (sequence?.duration(total) ?? total)) return false;
  return sequence ? sequence.matches(playback.cueNext, total) : playback.cueNext === undefined;
}
