import { useState } from "react";
import { Link } from "react-router-dom";
import type { SourceTrack } from "../api/types";
import { useServices } from "../app/services";
import { TrackCover } from "../components/TrackCover";
import { TrackRowActions } from "../components/TrackRowActions";
import { duration, Icon, IconButton } from "../components/ui";
import { Tooltip } from "../components/Tooltip";
import { useSourceName } from "../components/use-source-name";
import { CreditLinks } from "../features/library/TrackCredits";
import { TrackDetails } from "../features/matching/TrackDetails";
import { AddToPlaylist } from "../features/playlists/AddToPlaylist";
import { tr } from "../i18n";
import { PlayerFavorite } from "./PlayerFavorite";
import { originLabel, originRoute } from "./playback-origin";
import { queueIdentity } from "./queue-identity";

export function QueueRow({ track, index, current, multipleVersions, onNavigate }: {
  track: SourceTrack; index: number; current: boolean; multipleVersions: boolean; onNavigate: () => void;
}) {
  const services = useServices();
  const sourceName = useSourceName();
  const [dialog, setDialog] = useState<"playlist" | "details" | null>(null);
  const title = track.title || track.displayName;
  const { playbackOrigin: origin } = track;
  const route = origin && (track.playbackOriginRoute ?? originRoute(origin));
  const from = tr("来自 {0}", { 0: origin ? originLabel(origin) : tr("未知") });
  const artists = track.catalogArtists?.length ? track.catalogArtists : track.artists ?? [];
  const play = () => services.playQueueIndex(index);
  const version = multipleVersions && (queueIdentity(track)[1] === 0 ? tr("跟随曲目默认来源")
    : `${sourceName(track.providerInstanceId)} · ${track.displayName}`);
  return <li className={`queue-row${version ? " queue-versioned" : ""}`}>
    <button type="button" className={`queue-play${current ? " selected" : ""}`} aria-current={current ? "true" : undefined}
      aria-label={title} onClick={play}>
      <TrackCover track={track} />
      <span className="queue-copy"><span title={title}>{title}</span>{version && <small title={version}>{version}</small>}</span>
    </button>
    {artists.length ? <CreditLinks category="歌手" credits={artists} onNavigate={onNavigate} /> : <span className="track-credits">{tr("未知歌手")}</span>}
    <div className="queue-tail">
      <span className="queue-duration">{duration(track.durationMs)}</span>
      <div className="queue-actions">
        <Tooltip label={from}>{route
          ? <Link className="icon-button queue-origin" to={route} title={from} aria-label={from} onClick={onNavigate}><Icon name="link" /></Link>
          : <span className="icon-button queue-origin muted" role="img" aria-label={from}><Icon name="link" /></span>}</Tooltip>
        <PlayerFavorite track={track} />
        <IconButton icon="plus" label={tr("添加到歌单")} onClick={() => setDialog("playlist")} />
        <TrackRowActions title={title} menuActions={[
          { label: tr("播放"), icon: "play", run: play },
          { label: tr("下一首播放"), icon: "next", run: () => services.playNext([track]) },
          { label: tr("详情"), icon: "search", run: () => setDialog("details") },
        ]} />
      </div>
    </div>
    {dialog === "playlist" && <AddToPlaylist tracks={[track]} origin={origin ?? null} close={() => setDialog(null)} />}
    {dialog === "details" && <TrackDetails track={track} close={() => setDialog(null)} />}
  </li>;
}
