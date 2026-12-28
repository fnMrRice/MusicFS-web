import type { SourceTrack } from "../api/types";
import { sameCue } from "../api/cue";

export function queueIdentity(item: SourceTrack): [string, string | 0] {
  const selection = item.playbackSelection;
  return selection ? [selection.trackId, item.cue ? item.sourceTrackId : selection.forcedSourceTrackId ?? 0]
    : [item.recordingId ?? item.sourceTrackId, item.sourceTrackId];
}

export function queueKey(item: SourceTrack) {
  const pair = queueIdentity(item);
  return JSON.stringify(item.cue ? [...pair, item.cue.startFrames, item.cue.endFrames] : pair);
}

export function sameSource(a?: SourceTrack | null, b?: SourceTrack | null) {
  return !!a && !!b && a.sourceTrackId === b.sourceTrackId && sameCue(a.cue, b.cue);
}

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
