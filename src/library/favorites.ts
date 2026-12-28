import { ApiError, errorMessage } from "../api/client";
import type { FavoriteEntry, FavoritesApi } from "../api/favorites";
import { trackKey, type MusicTrack, type TrackItem } from "../api/music-catalog";
import type { TrackSelection } from "../api/track-selection";
import { Store } from "../app/store";

interface FavoritesSnapshot {
  items: MusicTrack[]; loaded: boolean; loading: boolean; error: string | null; pending: string[];
}
const initial = (): FavoritesSnapshot => ({ items: [], loaded: false, loading: false, error: null, pending: [] });

export function favoriteTrackId(track: TrackItem): string {
  return track.playbackSelection?.trackId ?? trackKey(track);
}

export class FavoritesState extends Store<FavoritesSnapshot> {
  private session: string | null = null;
  private generation = 0;
  private entries = new Map<string, FavoriteEntry>();
  private aliases = new Map<string, string>();
  private sourcesByTrack = new Map<string, string[]>();
  private savedSources: Map<string, string> | null = null;
  private requests = new Set<AbortController>();
  private writes = new Map<string, Promise<void>>();
  private loading: Promise<void> | null = null;
  private changes: Map<string, FavoriteEntry | null> | null = null;
  private overrides = new Map<string, boolean>();
  private dirty = false;
  private batchRevision = 0;
  constructor(private api: Pick<FavoritesApi, "page" | "add" | "remove" | "batch">) { super(initial()); }
  setSession(instance: string): void {
    const session = instance;
    if (session === this.session) return;
    this.clear();
    this.session = session;
  }
  clear(): void {
    ++this.generation;
    this.requests.forEach((request) => request.abort());
    this.requests.clear();
    this.writes.clear();
    this.entries.clear();
    this.aliases.clear();
    this.sourcesByTrack.clear();
    this.savedSources = null;
    this.overrides.clear();
    this.dirty = false;
    this.changes = null;
    this.loading = null;
    this.session = null;
    this.set(initial());
  }
  private canonicalId(id: string): string {
    const known = this.aliases.get(id);
    if (known !== undefined) return known;
    if (this.entries.has(id)) return id;
    // 按来源筛选的曲库可能只列出部分版本，仍需识别收藏快照里的其他版本。
    if (!this.savedSources) {
      this.savedSources = new Map();
      for (const { musicTrack } of this.entries.values()) {
        for (const { sourceTrackId } of musicTrack.selectedSource?.versions ?? []) {
          if (!this.savedSources.has(sourceTrackId)) this.savedSources.set(sourceTrackId, musicTrack.trackId);
        }
      }
    }
    return this.savedSources.get(id) ?? id;
  }
  private remember(track: MusicTrack): void {
    for (const id of this.sourcesByTrack.get(track.trackId) ?? []) {
      if (this.aliases.get(id) === track.trackId) this.aliases.delete(id);
    }
    const ids = (track.selectedSource?.versions ?? []).map(source => source.sourceTrackId);
    if (ids.length) this.sourcesByTrack.set(track.trackId, ids);
    else this.sourcesByTrack.delete(track.trackId);
    for (const id of ids) {
      this.aliases.set(id, track.trackId);
      const override = this.overrides.get(id);
      if (override !== undefined && !this.overrides.has(track.trackId)) this.overrides.set(track.trackId, override);
      if (id !== track.trackId) this.overrides.delete(id);
    }
  }
  private setEntry(id: string, entry: FavoriteEntry | null): void {
    if (entry) this.entries.set(id, entry);
    else if (!this.entries.delete(id)) return;
    this.savedSources = null;
  }
  has(id: string): boolean {
    const canonical = this.canonicalId(id);
    return this.overrides.get(canonical) ?? this.entries.has(canonical);
  }
  invalidate(): void { this.dirty = true; ++this.batchRevision; }
  // 批量接口返回来源 ID；仅用已知曲目资料更新列表，未知资料留待下次读取。
  applyBatch(ids: string[], favorite: boolean, tracks: TrackItem[]): void {
    this.invalidate();
    const known = new Map<string, MusicTrack>();
    for (const item of tracks) {
      if (!("trackId" in item)) continue;
      this.remember(item);
      known.set(item.trackId, item);
      item.selectedSource?.versions?.forEach((source) => known.set(source.sourceTrackId, item));
    }
    // 在整批写入前解析所有来源，让属于同一首歌的版本看到同一份收藏资料。
    const resolved = ids.map(sourceId => {
      const track = known.get(sourceId);
      return { id: track?.trackId ?? this.canonicalId(sourceId), track };
    });
    for (const { id, track } of resolved) {
      this.overrides.set(id, favorite);
      if (!favorite) this.setEntry(id, null);
      else if (track && !this.entries.has(id)) this.setEntry(id, { musicTrack: track, track: track.selectedSource, recordedAt: new Date().toISOString() });
      if (!favorite || this.entries.has(id)) this.changes?.set(id, this.entries.get(id) ?? null);
    }
    this.set({ ...this.value, items: this.tracks(), error: null });
  }
  load = (refresh = false): Promise<void> => {
    if (!this.session) return Promise.resolve();
    if (this.loading) return this.loading;
    if (this.value.loaded && !refresh && !this.dirty) return Promise.resolve();
    const generation = this.generation;
    const batchRevision = this.batchRevision;
    const request = new AbortController();
    this.requests.add(request);
    const changes = new Map<string, FavoriteEntry | null>();
    this.changes = changes;
    this.set({ ...this.value, loading: true, error: null });
    const loading = this.readAll(request.signal).then((entries) => {
      if (generation !== this.generation) return;
      // 读取期间完成的写入已由服务端确认，不能被较早的列表快照覆盖。
      changes.forEach((entry, id) => { if (entry) entries.set(id, entry); else entries.delete(id); });
      if (batchRevision === this.batchRevision) {
        this.aliases.clear();
        this.sourcesByTrack.clear();
        this.overrides.clear();
        this.dirty = false;
      }
      entries.forEach((entry) => this.remember(entry.musicTrack));
      this.entries = entries;
      this.savedSources = null;
      this.set({ ...this.value, items: this.tracks(), loaded: true, error: null });
    }).catch((error) => {
      if (generation === this.generation) this.set({ ...this.value, error: errorMessage(error) });
    }).finally(() => {
      this.requests.delete(request);
      if (generation !== this.generation) return;
      this.loading = null;
      this.changes = null;
      this.set({ ...this.value, loading: false });
    });
    this.loading = loading;
    return loading;
  };
  // 曲目目录可能含无来源条目，不能把曲目 ID 当作来源 ID 发给批量接口。
  setFavorites(tracks: TrackItem[], favorite: boolean): Promise<void> {
    if (!tracks.length) return Promise.resolve();
    const key = tracks.length === 1 ? this.canonicalId(favoriteTrackId(tracks[0])) : "@batch";
    return this.scheduleWrite(key, async signal => {
      const byId = new Map<string, TrackItem[]>();
      for (const track of tracks) {
        const id = this.canonicalId(favoriteTrackId(track));
        const group = byId.get(id);
        if (group) group.push(track);
        else byId.set(id, [track]);
      }
      const ids = byId.keys();
      const confirmed = new Map<string, FavoriteEntry | null>();
      let failure: { cause: unknown } | undefined;
      const worker = async () => {
        while (!signal.aborted) {
          const next = ids.next();
          if (next.done) return;
          const id = next.value;
          try {
            if (favorite) confirmed.set(id, await this.api.add(id, signal));
            else {
              await this.api.remove(id, signal);
              confirmed.set(id, null);
            }
          } catch (cause) { failure ??= { cause }; }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, byId.size) }, worker));
      if (signal.aborted) return;
      // 请求期间可能刷新了收藏列表。删除前统一解析最新的来源映射，避免反复重建索引。
      const updates = Array.from(confirmed, ([id, entry]) => ({
        id, entry, canonicalId: entry?.musicTrack.trackId ?? this.canonicalId(id),
      }));
      // 保留部分成功的写入。整组选中项只排序并发布一次，避免每首都重绘收藏列表。
      for (const { id, entry, canonicalId } of updates) {
        if (entry) this.remember(entry.musicTrack);
        this.setEntry(canonicalId, entry);
        this.overrides.delete(id);
        this.overrides.delete(canonicalId);
        for (const track of byId.get(id)!) if ("sourceTrackId" in track) this.overrides.delete(track.sourceTrackId);
        this.changes?.set(canonicalId, entry);
      }
      if (confirmed.size) this.set({ ...this.value, items: this.tracks(), error: null });
      if (failure) throw failure.cause;
    });
  }
  setBatch(selection: TrackSelection, favorite: boolean, tracks: TrackItem[]): Promise<void> {
    return this.scheduleWrite("@batch", async signal => {
      this.invalidate();
      const result = await this.api.batch(selection, favorite, signal);
      if (!signal.aborted) this.applyBatch(result.sourceTrackIds, favorite, tracks);
    });
  }
  private scheduleWrite(key: string, write: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (!this.session) return Promise.reject(new ApiError("AUTH_REQUIRED", "Sign in to manage favorites", 401));
    const generation = this.generation;
    // 单曲只等待同一曲目与批量写入。批量操作等待所有在途写入，后续操作再等待整批完成。
    const previous = key === "@batch" ? this.writes.values() : [this.writes.get(key), this.writes.get("@batch")];
    const operation = Promise.allSettled(previous).then(async () => {
      if (generation !== this.generation) return;
      const request = new AbortController();
      this.requests.add(request);
      try {
        await write(request.signal);
      } catch (error) {
        if (generation !== this.generation) return;
        this.set({ ...this.value, error: errorMessage(error) });
        throw error;
      } finally { this.requests.delete(request); }
    }).finally(() => {
      if (generation !== this.generation || this.writes.get(key) !== operation) return;
      this.writes.delete(key);
      this.set({ ...this.value, pending: [...this.writes.keys()] });
    });
    this.writes.set(key, operation);
    this.set({ ...this.value, pending: [...this.writes.keys()], error: null });
    return operation;
  }
  private tracks(): MusicTrack[] {
    return [...this.entries.values()].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt) ||
      a.musicTrack.trackId.localeCompare(b.musicTrack.trackId)).map((entry) => entry.musicTrack);
  }
  private async readAll(signal: AbortSignal): Promise<Map<string, FavoriteEntry>> {
    for (let attempt = 0; ; ++attempt) {
      try {
        const entries = new Map<string, FavoriteEntry>();
        const cursors = new Set<string>();
        let cursor: string | null = null;
        let revision: string | null = null;
        do {
          const page = await this.api.page(cursor, signal);
          if (signal.aborted) throw new ApiError("CANCELLED", "Request cancelled");
          if (revision !== null && revision !== page.revision) throw new ApiError("CURSOR_EXPIRED", "Favorites revision changed", 410);
          revision = page.revision;
          page.items.forEach((entry) => entries.set(entry.musicTrack.trackId, entry));
          if (page.nextCursor && (page.nextCursor === cursor || cursors.has(page.nextCursor)))
            throw new ApiError("PAGINATION_STALLED", "Favorites pagination did not advance");
          if (cursor) cursors.add(cursor);
          cursor = page.nextCursor;
        } while (cursor);
        return entries;
      } catch (error) {
        if (attempt > 0 || signal.aborted || !(error instanceof ApiError) || error.code !== "CURSOR_EXPIRED" && error.status !== 410) throw error;
      }
    }
  }
}
