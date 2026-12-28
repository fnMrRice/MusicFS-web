export interface DiscTrack {
  number: number; composer: string; title: string;
  /** 已导入副本中的相对路径。整轨 CUE 共用音频时省略。 */
  source?: string;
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

type DiscError = "metadata" | { reason: "duplicate" | "path"; disc: number; track: number };

export function albumDiscError(value: unknown): DiscError | null {
  if (!Array.isArray(value) || value.length > MAX_DISCS) return "metadata";
  const sources = new Set<string>();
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
      const source = track.source;
      if (source === undefined || source === "") continue;
      if (typeof source !== "string" || bytes.encode(source).length > 4096 ||
          /^[a-z]:/i.test(source) || /[\\\p{Cc}]/u.test(source) ||
          source.split("/").some(part => !part || part === "." || part === ".."))
        return { reason: "path", disc: disc.number, track: track.number };
      if (sources.has(source)) return { reason: "duplicate", disc: disc.number, track: track.number };
      sources.add(source);
    }
  }
  return null;
}

export function isAlbumDiscs(value: unknown): value is AlbumDisc[] {
  return albumDiscError(value) === null;
}
