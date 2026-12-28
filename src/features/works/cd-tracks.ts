import { isAlbumDiscs, type AlbumDisc, type DiscTrack } from "../../api/album-discs";
import { ApiError } from "../../api/client";
import type { ScrapedTrack } from "../../api/scrapers";

// 补入首个可用的正整数，保留其他碟片与曲目的原编号和来源。
export function nextNumber(items: { number: number }[]) {
  const used = new Set(items.map(item => item.number));
  let number = 1;
  while (used.has(number)) number++;
  return number;
}

// 有本地草稿时只更新确定匹配的条目，保留包内路径、碟片封面和未收录的特典。
export function releaseDiscs(tracks: ScrapedTrack[], local?: AlbumDisc[]): AlbumDisc[] {
  const grouped = new Map<number, DiscTrack[]>();
  for (const item of tracks) {
    const disc = item.disc ?? 0;
    if (local?.length && (!item.number || !disc && local.length > 1)) continue;
    const items = grouped.get(disc) ?? [];
    items.push({ number: item.number || items.length + 1, title: item.title, composer: item.composer ?? "" });
    grouped.set(disc, items);
  }
  const result = Array.from(grouped, ([number, tracks]) => ({ number, tracks }));
  if (!isAlbumDiscs(result)) throw new ApiError("INVALID_RESPONSE", "Invalid release track list", 400);
  if (!local?.length) return result;
  return local.map(disc => {
    const single = local.length === 1 && result.length === 1 && (!disc.number || !result[0].number);
    const matches = single ? result[0].tracks : grouped.get(disc.number);
    if (!matches) return disc;
    const byNumber = new Map(matches.map(track => [track.number, track]));
    return { ...disc, tracks: disc.tracks.map(track => {
      const match = byNumber.get(track.number);
      return match ? { ...track, title: match.title, composer: match.composer || track.composer } : track;
    }) };
  });
}
