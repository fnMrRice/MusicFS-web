import { Link } from "react-router-dom";
import type { PlaybackOrigin } from "../../api/types";
import { tr } from "../../i18n";
import { originLabel, originRoute, readPlaybackOrigin } from "../../player/playback-origin";

export function PlaylistEntryOrigin({ addedFrom }: { addedFrom?: PlaybackOrigin }) {
  const origin = readPlaybackOrigin(addedFrom);
  if (!origin) return null;
  const label = tr("来自 {0}", { 0: originLabel(origin) });
  const route = originRoute(origin);
  return <small className="playlist-entry-origin" title={label}>
    {route ? <Link to={route}>{label}</Link> : label}
  </small>;
}
