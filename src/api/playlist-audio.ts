import type { Observation, OnlineInstance } from "./content";

export function supportsOnlinePlayback(source: OnlineInstance) {
  return source.availability === "available" &&
    source.capabilities.some(capability => capability.name === "stream.resolve" && capability.supported);
}

// 收藏夹会用占位项保留失效视频在原列表中的位置。其他来源的外部编号保持不透明。
function audioReference(source: OnlineInstance, id: string) {
  return source.platform !== "bilibili" || !id.startsWith("unavailable:");
}

export function canPlayPlaylist(source: OnlineInstance, observation: Observation | null) {
  return !!observation?.complete && supportsOnlinePlayback(source) &&
    observation.entries.some(entry => audioReference(source, entry.externalTrackId));
}

/** 按原曲序取第一次出现的编号。翻页只补充已知失效项，未加载的曲目仍可批量处理。 */
export function playlistAudioIds(source: OnlineInstance, entries: Observation["entries"], unavailable?: ReadonlySet<string>) {
  const ids = new Set<string>();
  for (const { externalTrackId: id } of [...entries].sort((a, b) => a.position - b.position)) {
    if (!unavailable?.has(id) && audioReference(source, id)) ids.add(id);
  }
  return [...ids];
}
