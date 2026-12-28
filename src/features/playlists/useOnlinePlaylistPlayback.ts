import { usePageOrigin } from "../../player/use-page-playback";
import { useEffect } from "react";
import type { Observation, OnlineInstance } from "../../api/content";
import { useServices, useStore } from "../../app/services";
import { canPlayPlaylist } from "../../api/playlist-audio";

export function useOnlinePlaylistPlayback(source: OnlineInstance, observation: Observation | null) {
  const { onlinePlaylistPlayback: playback } = useServices();
  const preparation = useStore(playback);
  const origin = usePageOrigin(observation?.playlist.title);
  const key = JSON.stringify([source.instanceId, source.accountId, source.accountRevision,
    observation?.playlist.externalId, observation?.observedAt]);
  const canPlay = canPlayPlaylist(source, observation);

  useEffect(() => () => playback.leave(key), [playback, key]);
  return {
    canPlay,
    busy: preparation.key === key && preparation.busy,
    error: preparation.key === key ? preparation.error : null,
    play: () => { if (canPlay && observation) void playback.start(key, source, observation.entries, origin); },
    cancel: () => { if (playback.value.key === key) playback.cancel(); },
  };
}
