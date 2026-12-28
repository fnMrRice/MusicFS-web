import type { ComponentProps } from "react";
import type { OnlineInstance, OnlineTrack } from "../api/content";
import { onlineCommentSource, supportsComments } from "../api/comments";
import { useServices } from "../app/services";
import type { MenuAction } from "../components/ContextMenu";
import { TrackRowActions } from "../components/TrackRowActions";
import { Cover, duration, Icon } from "../components/ui";
import { tr } from "../i18n";
import { OnlineAudioFeedback, useOnlineAudioActions } from "./OnlineAudioActions";
import { externalLink } from "./scrapers/fields";
import { versionLabel } from "./library/download-format";
import { formatPair } from "../player/format";
import { CreditCell } from "./library/TrackCredits";
import type { PlaybackOrigin } from "../api/types";
import { PlaylistEntryOrigin } from "./playlists/PlaylistEntryOrigin";

interface Props {
  source: OnlineInstance;
  track: OnlineTrack | null;
  position?: number;
  selection: "track" | "source";
  showAlbum?: boolean;
  playable: boolean;
  favorite?: ComponentProps<typeof TrackRowActions>["favorite"];
  add?: (track: OnlineTrack) => void;
  download?: (track: OnlineTrack) => void;
  select?: (id: string) => void;
  selected: boolean;
  addedFrom?: PlaybackOrigin;
}

export function OnlineTrackRow({ source, track, position, selection, showAlbum, playable, favorite, add, download, select, selected, addedFrom }: Props) {
  const services = useServices();
  const instance = source.instanceId;
  const audio = useOnlineAudioActions(instance, track?.externalId, selection);
  const title = track?.title ?? tr("内容已失效或不可用");
  const cover = <Cover src={externalLink(track?.coverUrl ?? undefined)} />;
  const versions = track?.downloadVersions ?? [];
  const formats = [...new Set(versions.filter(v => v.formatMeasured).map(v => formatPair(v.container, v.codec)).filter(Boolean))];
  const menu: MenuAction[] = [];
  const openComments = track && supportsComments(source)
    ? () => services.commentTarget.set({ track, source: onlineCommentSource(source, track) }) : undefined;
  if (playable && openComments) menu.push({ label: tr("查看评论"), icon: "comments", run: openComments });
  if (track && add) menu.push({ label: tr("添加到歌单"), icon: "plus", run: () => add(track) });
  if (track && download) menu.push({ label: tr("下载"), icon: "download", run: () => download(track) });
  return <tr className={selected ? "checked" : undefined}>
    {select && <td>{track && <input type="checkbox" checked={selected}
      aria-label={tr("选择 {0}", { 0: title })} onChange={() => select(track.externalId)} />}</td>}
    {position !== undefined && <td>{position + 1}</td>}
    <td aria-label={title}>
      {playable && track
        ? <button type="button" className="track-play online-track-title" disabled={audio.busy}
            title={tr("播放 {0}", { 0: title })} onClick={audio.play}>
            {cover}<span>{title}</span>
          </button>
        : <span className="online-track-title">{cover}<span>{title}</span></span>}
      <PlaylistEntryOrigin addedFrom={addedFrom} />
      {versions.length === 1 && <small className="online-download-format">{tr("已下载")} · {versionLabel(versions[0])}</small>}
      {versions.length > 1 && <details className="online-download-format">
        <summary>{[tr("已下载 · {0} 个版本", { 0: versions.length }), ...formats].join(" · ")}</summary>
        <ul>{versions.map(version => <li key={version.versionId}>{versionLabel(version)}</li>)}</ul>
      </details>}
    </td>
    <CreditCell category="歌手" credits={track?.artists} />
    {showAlbum && <CreditCell category="专辑" credits={track?.album ? [track.album] : []} />}
    <td>{duration(track?.durationMs ?? null)}</td>
    {(playable || add || download || supportsComments(source)) && <td className="track-actions-cell">{track && <>
      {!playable && openComments && <button type="button" className="open-track-comments" onClick={openComments}>
        <Icon name="comments" size={16} />{tr("查看评论")}
      </button>}
      {(playable || add || download) && <TrackRowActions title={title} play={playable ? audio.play : undefined}
        playNext={playable ? audio.playNext : undefined}
        enqueue={playable ? audio.enqueue : undefined} playbackDisabled={audio.busy}
        favorite={favorite} menuActions={menu} />}
      <OnlineAudioFeedback {...audio} />
    </>}</td>}
  </tr>;
}
