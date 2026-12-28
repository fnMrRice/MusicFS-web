import { isCueRange, type CueRange } from "./cue";

export interface DiscTrack {
  number: number; composer: string; title: string;
  /** 已导入副本中的相对路径，整轨 CUE 的各曲目共用此路径。 */
  source?: string;
  cue?: CueRange;
}
export interface AlbumDisc { number: number; tracks: DiscTrack[]; coverImage?: string }

export const MAX_DISCS = 99;
export const MAX_DISC_TRACKS = 999;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const number = (value: unknown, min: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= 999;
const text = (value: unknown): value is string =>
  typeof value === "string" && [...value].length <= 256 && !/\p{Cc}/u.test(value);
const bytes = new TextEncoder();

type DiscError = "metadata" | { reason: "duplicate" | "path" | "cue" | "overlap"; disc: number; track: number };
interface Binding { disc: number; track: number; cue?: CueRange }

export function albumDiscError(value: unknown): DiscError | null {
  if (!Array.isArray(value) || value.length > MAX_DISCS) return "metadata";
  const sources = new Map<string, Binding[]>();
  const discs = new Set<number>();
  for (const disc of value) {
    if (!record(disc) || !number(disc.number, 0) || discs.has(disc.number) ||
        !Array.isArray(disc.tracks) || disc.tracks.length > MAX_DISC_TRACKS) return "metadata";
    discs.add(disc.number);
    if (disc.coverImage !== undefined && (typeof disc.coverImage !== "string" || disc.coverImage.length > 699075 ||
        !/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(disc.coverImage))) return "metadata";
    const numbers = new Set<number>();
    for (const track of disc.tracks) {
      if (!record(track) || !number(track.number, 1) || numbers.has(track.number) ||
          !text(track.title) || !track.title.trim() || !text(track.composer)) return "metadata";
      numbers.add(track.number);
      const { source, cue } = track;
      const location = { disc: disc.number, track: track.number };
      if (cue !== undefined && (!isCueRange(cue) || !source)) return { reason: "cue", ...location };
      if (source === undefined || source === "") continue;
      if (typeof source !== "string" || bytes.encode(source).length > 4096 ||
          /^[a-z]:/i.test(source) || /[\\\p{Cc}]/u.test(source) ||
          source.split("/").some(part => !part || part === "." || part === ".."))
        return { reason: "path", ...location };
      const bindings = sources.get(source) ?? [];
      if (bindings.length && (!cue || !bindings[0].cue)) return { reason: "duplicate", ...location };
      bindings.push({ ...location, cue });
      sources.set(source, bindings);
    }
  }
  // 仅排序校验用的引用，保留用户填写的碟片和曲目顺序。
  for (const bindings of sources.values()) {
    if (bindings.length < 2) continue;
    bindings.sort((a, b) => a.cue!.startFrames - b.cue!.startFrames);
    for (let i = 1; i < bindings.length; i++) {
      const { disc, track, cue } = bindings[i];
      if ((bindings[i - 1].cue!.endFrames ?? Infinity) > cue!.startFrames)
        return { reason: "overlap", disc, track };
    }
  }
  return null;
}

export function isAlbumDiscs(value: unknown): value is AlbumDisc[] {
  return albumDiscError(value) === null;
}
