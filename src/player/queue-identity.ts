import type { SourceTrack } from "../api/types";

export function queueIdentity(item: SourceTrack): [string, string | 0] {
  const selection = item.playbackSelection;
  return selection ? [selection.trackId, selection.forcedSourceTrackId ?? 0]
    : [item.recordingId ?? item.sourceTrackId, item.sourceTrackId];
}

export const queueKey = (item: SourceTrack) => JSON.stringify(queueIdentity(item));

export function uniqueAvailable(tracks: SourceTrack[], existing: SourceTrack[] = []): SourceTrack[] {
  const keys = new Set(existing.map(queueKey));
  return tracks.filter(track => {
    if (track.availability !== "available") return false;
    const key = queueKey(track);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}
