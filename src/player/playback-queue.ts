import type { SourceTrack } from "../api/types";
import { Store } from "../app/store";
import { queueKey, uniqueAvailable } from "./queue-identity";

export type PlaybackMode = "sequence" | "repeat-one" | "repeat-all" | "shuffle";
export interface PlaybackQueueState {
  items: SourceTrack[];
  index: number;
  mode: PlaybackMode;
}
interface Selection {
  items: SourceTrack[];
  index: number;
  history: number[];
  future: number[];
  priority: number[];
}
export interface PlaybackQueueSnapshot extends PlaybackQueueState {
  history: number[];
  future: number[];
  priority: number[];
}

export class PlaybackQueue extends Store<PlaybackQueueState> {
  private history: number[] = [];
  private future: number[] = [];
  private priority: number[] = [];
  private settled: Selection | null = null;
  private pending = false;
  private pendingRecorded = false;

  constructor(private random: () => number = Math.random) {
    super({ items: [], index: -1, mode: "sequence" });
  }

  get selectionPending() { return this.pending; }

  get followsOrder() {
    return !this.priority.length && (this.value.mode === "sequence" || this.value.mode === "repeat-all");
  }

  snapshot(): PlaybackQueueSnapshot {
    // 淡出结束前，缓存仍指向实际播放的那一项及其导航历史。
    const settled = this.pending ? this.settled : null;
    const { items, index } = settled ?? this.value;
    const history = [...(settled?.history ?? this.history)], future = [...(settled?.future ?? this.future)];
    while (history.at(-1) === index) history.pop();
    while (future.at(-1) === index) future.pop();
    return { items, index, mode: this.value.mode, history, future, priority: [...(settled?.priority ?? this.priority)] };
  }

  restore(snapshot: PlaybackQueueSnapshot): void {
    this.forgetSelection();
    this.history = snapshot.history;
    this.future = snapshot.future;
    this.priority = snapshot.priority;
    this.set({ items: snapshot.items, index: snapshot.index, mode: snapshot.mode });
  }

  commitSelection(): void {
    const { items, index } = this.value;
    // 连续切歌可能绕回当前条目，未开始播放的中间选择不应进入历史。
    while (this.history.at(-1) === index) this.history = this.history.slice(0, -1);
    while (this.future.at(-1) === index) this.future = this.future.slice(0, -1);
    this.pending = false;
    this.pendingRecorded = false;
    this.settled = { items, index, history: this.history, future: this.future, priority: this.priority };
    this.set(this.value);
  }

  rollbackSelection(): void {
    if (!this.settled) return;
    const { items, index, history, future, priority } = this.settled;
    this.history = history;
    this.future = future;
    this.priority = priority;
    this.pending = false;
    this.pendingRecorded = false;
    this.set({ ...this.value, items, index });
  }

  clear(): void {
    this.forgetSelection();
    this.set({ items: [], index: -1, mode: "sequence" });
  }

  forgetSelection(): void {
    this.settled = null;
    this.history = [];
    this.future = [];
    this.priority = [];
    this.pending = false;
    this.pendingRecorded = false;
  }

  setMode(mode: PlaybackMode): void {
    if (this.value.mode === mode) return;
    this.history = [];
    this.future = [];
    this.pendingRecorded = false;
    if (this.settled) this.settled = { ...this.settled, history: [], future: [] };
    this.set({ ...this.value, mode });
  }

  replace(track: SourceTrack, items?: SourceTrack[]): void {
    const candidates = uniqueAvailable(items ?? [track]);
    const key = queueKey(track);
    const index = candidates.findIndex(item => queueKey(item) === key);
    this.history = [];
    this.future = [];
    this.priority = [];
    this.pending = true;
    this.pendingRecorded = false;
    this.set({ ...this.value, items: candidates, index });
  }

  enqueue(tracks: SourceTrack[], updateOrigins = true): void {
    const previous = this.value;
    const additions = uniqueAvailable(tracks, previous.items);
    const refreshed = updateOrigins ? this.refreshOrigins(previous.items, tracks) : previous.items;
    if (!additions.length && refreshed === previous.items) return;
    const items = additions.length ? [...refreshed, ...additions] : refreshed;
    if (this.settled?.items === previous.items) this.settled = { ...this.settled, items };
    this.set({ ...previous, items });
  }

  selectOrAppend(track: SourceTrack): void {
    const { items } = this.value;
    const key = queueKey(track);
    const match = items.findIndex(item => queueKey(item) === key);
    this.enqueue([track]);
    this.select(match >= 0 ? match : items.length);
  }

  playNext(tracks: SourceTrack[]): void {
    const previous = this.value;
    const current = previous.items[previous.index];
    const additions = uniqueAvailable(tracks, current ? [current] : []);
    if (!additions.length) { this.enqueue(tracks); return; }
    // 已在队列的目标直接挪到当前项之后，并同步修正随机历史和插播顺序。
    const moved = new Set(additions.map(queueKey));
    const existing = new Map(previous.items.map(item => [queueKey(item), item]));
    const refreshed = this.refreshOrigins(previous.items, tracks);
    const remaining = refreshed.filter(item => !moved.has(queueKey(item)));
    const position = remaining.indexOf(refreshed[previous.index]) + 1;
    const next = additions.map(item => item.playbackOrigin ? item : existing.get(queueKey(item)) ?? item);
    const items = [...remaining.slice(0, position), ...next, ...remaining.slice(position)];
    const positions = new Map(items.map((item, index) => [queueKey(item), index]));
    const relocate = (index: number) => index < 0 ? -1 : positions.get(queueKey(previous.items[index]))!;
    const priority = additions.map((_, index) => position + index);
    const requeue = (entries: number[]) => [...priority, ...entries
      .filter(index => !moved.has(queueKey(previous.items[index]))).map(relocate)];
    this.history = this.history.map(relocate);
    this.future = this.future.map(relocate);
    this.priority = requeue(this.priority);
    // 插入是独立的队列编辑；取消淡出切歌时仍保留它，并恢复实际播放条目的位置。
    if (this.settled?.items === previous.items) {
      const index = relocate(this.settled.index);
      this.settled = {
        items, index,
        history: this.settled.history.map(relocate), future: this.settled.future.map(relocate),
        priority: requeue(this.settled.priority).filter(entry => entry !== index),
      };
    }
    this.set({ ...previous, items, index: relocate(previous.index) });
  }

  private refreshOrigins(items: SourceTrack[], incoming: SourceTrack[]): SourceTrack[] {
    const origins = new Map(incoming.filter(track => track.playbackOrigin && track.availability === "available").map(track => [queueKey(track), track]));
    if (!origins.size) return items;
    let refreshed = items;
    items.forEach((track, index) => {
      const next = origins.get(queueKey(track));
      if (!next || next.playbackOrigin === track.playbackOrigin && next.playbackOriginRoute === track.playbackOriginRoute) return;
      if (refreshed === items) refreshed = [...items];
      refreshed[index] = next;
    });
    return refreshed;
  }

  select(index: number): SourceTrack | null {
    if (!Number.isInteger(index) || !this.value.items[index]) return null;
    if ((!this.pending || this.pendingRecorded) && this.value.mode === "shuffle" && this.value.index >= 0 && this.value.index !== index) {
      this.history = [...this.history, this.value.index];
    }
    this.future = [];
    this.priority = this.priority.filter((entry) => entry !== index);
    this.pending = true;
    this.pendingRecorded = false;
    this.set({ ...this.value, index });
    return this.value.items[index];
  }

  canAdvance(direction: number): boolean {
    const { items, index, mode } = this.value;
    if (!items.length || !Number.isFinite(direction) || !direction) return false;
    if (index < 0) return direction > 0;
    if (direction > 0 && this.priority.length) return true;
    if (mode === "shuffle") return direction < 0 ? this.history.length > 0 : items.length > 1;
    if (mode === "repeat-all") return true;
    return direction < 0 ? index > 0 : index < items.length - 1;
  }

  advance(direction: number, ended = false): SourceTrack | null {
    const { items, index, mode } = this.value;
    if (ended && index >= 0 && !this.priority.length && (mode === "repeat-one" || (mode === "shuffle" && items.length === 1))) {
      this.pending = true;
      this.pendingRecorded = false;
      return items[index] ?? null;
    }
    if (!this.canAdvance(direction)) return null;
    let target = index + Math.sign(direction);
    let recorded = false;
    if (direction > 0 && this.priority.length) {
      target = this.priority[0];
      this.priority = this.priority.slice(1);
      if (mode === "shuffle" && (!this.pending || this.pendingRecorded) && index >= 0) {
        this.history = [...this.history, index];
      }
    } else if (mode === "shuffle") {
      if (direction < 0) {
        target = this.history[this.history.length - 1];
        this.history = this.history.slice(0, -1);
        if (!this.pending || this.pendingRecorded) this.future = [...this.future, index];
        recorded = true;
      } else {
        recorded = this.future.length > 0;
        target = this.future[this.future.length - 1] ?? this.randomIndex();
        this.future = this.future.slice(0, -1);
        if ((!this.pending || this.pendingRecorded) && index >= 0) this.history = [...this.history, index];
      }
    } else if (mode === "repeat-all") target = (target + items.length) % items.length;
    this.pending = true;
    this.pendingRecorded = recorded;
    this.set({ ...this.value, index: target });
    return items[target];
  }

  shuffle(): void {
    const previous = this.value;
    if (previous.items.length < 2) return;
    const order = previous.items.map((_, index) => index);
    for (let i = order.length - 1; i > 0; --i) {
      const j = Math.floor(this.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const items = order.map((index) => previous.items[index]);
    const positions = new Map(order.map((old, current) => [old, current]));
    const relocate = (index: number) => positions.get(index) ?? -1;
    this.history = this.history.map(relocate);
    this.future = this.future.map(relocate);
    this.priority = this.priority.map(relocate);
    if (this.settled?.items === previous.items) {
      this.settled = {
        items, index: relocate(this.settled.index),
        history: this.settled.history.map(relocate), future: this.settled.future.map(relocate),
        priority: this.settled.priority.map(relocate),
      };
    }
    this.set({ ...previous, items, index: relocate(previous.index) });
  }

  private randomIndex(): number {
    const { items, index } = this.value;
    // 从连续的候选序号中抽取，越过当前项时将序号右移一位。
    const count = index < 0 ? items.length : items.length - 1;
    const choice = Math.floor(this.random() * count);
    return index >= 0 && choice >= index ? choice + 1 : choice;
  }
}
