import type { SourceTrack } from "../api/types";
import { isCueRange } from "../api/cue";
import { catalogArtworkPath, onlineArtworkPath } from "../api/artwork";
import { PlaybackQueue, type PlaybackQueueSnapshot } from "./playback-queue";
import { queueIdentity, queueKey } from "./queue-identity";
import { readOriginRoute, readPlaybackOrigin } from "./playback-origin";

const storageKey = "musicfs:playback-queue:v1";
const modes = ["sequence", "repeat-one", "repeat-all", "shuffle"];
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): string | null => typeof value === "string" ? value : null;
const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

function trackMetadata(value: unknown): SourceTrack | null {
  if (!record(value) || typeof value.sourceTrackId !== "string" || !value.sourceTrackId ||
    typeof value.providerInstanceId !== "string" || !value.providerInstanceId ||
    typeof value.displayName !== "string" || value.availability !== "available") return null;
  const cue = value.cue;
  if (cue !== undefined && !isCueRange(cue)) return null;
  const selection = value.playbackSelection;
  const playbackSelection = typeof value.trackId === "string" && value.trackId &&
    (value.versionId === 0 || typeof value.versionId === "string" && value.versionId)
    ? { trackId: value.trackId, forcedSourceTrackId: value.versionId || null }
    : record(selection) && typeof selection.trackId === "string" && selection.trackId &&
    (selection.forcedSourceTrackId === null || typeof selection.forcedSourceTrackId === "string" && selection.forcedSourceTrackId)
    ? { trackId: selection.trackId, forcedSourceTrackId: selection.forcedSourceTrackId } : undefined;
  // 只保留播放和展示所需元数据，不缓存版本树、未知字段及播放会话。
  return {
    sourceTrackId: value.sourceTrackId, providerInstanceId: value.providerInstanceId,
    cue: cue && { startFrames: cue.startFrames, endFrames: cue.endFrames },
    displayName: value.displayName, availability: value.availability,
    title: text(value.title), artists: Array.isArray(value.artists) ? value.artists.filter((artist) => typeof artist === "string") : null,
    durationMs: number(value.durationMs), codec: text(value.codec), container: text(value.container),
    bitrateBps: number(value.bitrateBps), sampleRateHz: number(value.sampleRateHz),
    assetId: text(value.assetId), recordingId: text(value.recordingId), coverObjectId: text(value.coverObjectId),
    onlineCoverPath: onlineArtworkPath(value.onlineCoverPath), catalogCoverPath: catalogArtworkPath(text(value.catalogCoverPath)),
    album: text(value.album), genre: text(value.genre), playbackSelection,
    catalogArtists: Array.isArray(value.catalogArtists) ? value.catalogArtists.flatMap(artist =>
      record(artist) && typeof artist.artistId === "string" && artist.artistId && typeof artist.name === "string" && artist.name
        ? [{ artistId: artist.artistId, name: artist.name }] : []) : undefined,
    playbackOrigin: readPlaybackOrigin(value.playbackOrigin), playbackOriginRoute: readOriginRoute(value.playbackOriginRoute),
  };
}

function readSnapshot(value: unknown): PlaybackQueueSnapshot | null {
  if (!record(value) || !Array.isArray(value.items) || typeof value.mode !== "string" || !modes.includes(value.mode)) return null;
  const items = value.items.map(trackMetadata);
  if (items.some((item) => item === null)) return null;
  // 旧缓存可能重复，折叠后仍让当前位置和切歌历史指向原来的曲目版本。
  const unique: SourceTrack[] = [], positions = new Map<string, number>();
  const relocated = (items as SourceTrack[]).map(item => {
    const key = queueKey(item), known = positions.get(key);
    if (known !== undefined) return known;
    positions.set(key, unique.length);
    return unique.push(item) - 1;
  });
  const position = (index: unknown) => typeof index === "number" && Number.isInteger(index) ? relocated[index] ?? -1 : -1;
  const indices = (entries: unknown): number[] => Array.isArray(entries) ? entries.map(position).filter(i => i >= 0) : [];
  const index = position(value.index);
  return {
    items: unique, index,
    mode: value.mode as PlaybackQueueSnapshot["mode"],
    history: indices(value.history), future: indices(value.future), priority: [...new Set(indices(value.priority))].filter(entry => entry !== index),
  };
}

// 只去掉对象外层的大括号，字段名和值均由 JSON.stringify 转义。
function serializedFields(fields: object): string {
  return JSON.stringify(fields).slice(1, -1);
}

export class QueuePersistence {
  private serverAddress: string | null = null;
  private lastWrite: { items: SourceTrack[]; encodedItems: string; navigation: string } | null = null;
  private unsaved: { serverAddress: string; snapshot: PlaybackQueueSnapshot } | null = null;

  constructor(private queue: PlaybackQueue) {
    queue.subscribe(() => this.save());
  }

  setServer(serverAddress: string): void {
    if (serverAddress === this.serverAddress) {
      this.lastWrite = null;
      this.queue.restore(this.queue.snapshot());
      return;
    }
    this.detach();
    this.queue.clear();
    this.serverAddress = serverAddress;
    const unsaved = this.unsaved;
    this.unsaved = null;
    if (unsaved?.serverAddress === serverAddress) {
      this.queue.restore(unsaved.snapshot);
      return;
    }
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      const snapshot = record(saved) && saved.serverAddress === serverAddress ? readSnapshot(saved.queue) : null;
      if (snapshot) this.queue.restore(snapshot);
      else localStorage.removeItem(storageKey);
    } catch {
      // 存储不可用或缓存损坏时仍允许使用内存队列。
    }
  }

  detach(): void {
    this.serverAddress = null;
    this.lastWrite = null;
  }

  clear(): void {
    this.detach();
    this.unsaved = null;
    try { localStorage.removeItem(storageKey); } catch { /* 存储不可用时仍清空内存。 */ }
    this.queue.clear();
  }

  private save(): void {
    if (!this.serverAddress) return;
    const snapshot = this.queue.snapshot();
    try {
      const { items, ...state } = snapshot;
      const navigation = serializedFields(state);
      const previous = this.lastWrite?.items === items ? this.lastWrite : null;
      if (previous?.navigation === navigation) return;
      // 队列编辑会替换条目数组；切歌时复用已编码的曲目，仍以单键原子写入。
      const encodedItems = previous?.encodedItems ?? JSON.stringify(items.map(item => {
        const [trackId, versionId] = queueIdentity(item);
        return { ...trackMetadata(item), playbackSelection: undefined, trackId, versionId };
      }));
      const owner = serializedFields({ serverAddress: this.serverAddress });
      localStorage.setItem(storageKey, `{${owner},"queue":{${navigation},"items":${encodedItems}}}`);
      this.lastWrite = { items, encodedItems, navigation };
      this.unsaved = null;
    } catch {
      // 本地存储写满时，同页重新登录仍可恢复这次编辑。
      this.lastWrite = null;
      this.unsaved = { serverAddress: this.serverAddress, snapshot };
    }
  }
}
