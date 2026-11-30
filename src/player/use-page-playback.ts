import { createContext, useContext } from "react";
import { useLocation } from "react-router-dom";
import type { SourceTrack } from "../api/types";
import { useServices } from "../app/services";
import { originForPage, withQueueOrigin } from "./playback-origin";

export const OriginName = createContext<string | undefined>(undefined);

export function usePageOrigin(name?: string, searchProvider?: string) {
  const { pathname, search } = useLocation();
  const scope = useContext(OriginName);
  return originForPage(pathname, search, name ?? scope, searchProvider);
}

export function usePagePlayback(searchProvider?: string) {
  const services = useServices();
  const origin = usePageOrigin(undefined, searchProvider);
  const mark = (track: SourceTrack) => withQueueOrigin(track, origin);
  return {
    play: (track: SourceTrack, items?: SourceTrack[]) => services.play(mark(track), items?.map(mark)),
    playSelection: (tracks: SourceTrack[]) => services.playSelection(tracks.map(mark)),
    playNext: (tracks: SourceTrack[]) => services.playNext(tracks.map(mark)),
    enqueue: (tracks: SourceTrack[]) => services.enqueue(tracks.map(mark)),
  };
}
