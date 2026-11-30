import { usePagePlayback } from "../../player/use-page-playback";
import { useEffect, useState } from "react";
import type { SourceTrack } from "../../api/types";
import { MatchingApi } from "../../api/matching";
import { useServices, useStore } from "../../app/services";
import { useSourceName } from "../../components/use-source-name";
import { duration, ErrorNotice } from "../../components/ui";
import { ContextMenu, type MenuAction } from "../../components/ContextMenu";
import { TrackRowActions } from "../../components/TrackRowActions";
import { TrackCover } from "../../components/TrackCover";
import { Modal } from "../../components/Modal";
import { useResource } from "../../components/query";
import { tr, useLocale } from "../../i18n";
import { useDecision } from "./useDecision";
import { TrackDetails } from "./TrackDetails";
import { SourceDownloads } from "../library/SourceDownloads";
import { TrackAudioFormat } from "../library/TrackAudioFormat";
import { trackAvailabilityMessage } from "../../library/track-availability";

export function TrackVersions({ tracks, parent, readGroup, revision, refresh, trackId, defaultSourceTrackId, manualSourceTrackId, menuActions, unlinkAllowed }: {
  tracks: SourceTrack[]; parent: SourceTrack; readGroup: boolean; revision?: number; refresh?: () => void;
  trackId: string; defaultSourceTrackId: string; manualSourceTrackId?: string | null;
  menuActions: (track: SourceTrack) => MenuAction[];
  unlinkAllowed: boolean;
}) {
  useLocale();
  const services = useServices();
  const playback = usePagePlayback();
  const matchingPending = useStore(services.matchingDecisions.pending);
  const sourceName = useSourceName();
  const [unlink, setUnlink] = useState<{ track: SourceTrack; revision?: number } | null>(null);
  const [details, setDetails] = useState<SourceTrack | null>(null);
  const [menu, setMenu] = useState<{ track: SourceTrack; x: number; y: number; origin: HTMLElement } | null>(null);
  const canChooseDefault = !!refresh;
  const current = useResource(`default-source-revision-${trackId}-${revision}-${readGroup}`, async signal => {
    // 文件夹和来源专辑的行只包含一个来源，需要读取整首曲目才能判断它是否为默认。
    const [state, group] = await Promise.all([
      revision === undefined && canChooseDefault ? new MatchingApi(services.client).revision(signal) : { revision },
      readGroup ? services.musicCatalog.track(tracks[0].sourceTrackId, signal, true) : null,
    ]);
    return { revision: state.revision, group };
  });
  const effectiveTrackId = current.data?.group?.trackId ?? trackId;
  const defaultId = readGroup ? current.data?.group?.selectedSource?.sourceTrackId : defaultSourceTrackId;
  const manualId = readGroup ? current.data?.group?.selectedSource?.manualSourceTrackId : manualSourceTrackId;
  const decision = useDecision(() => { current.reload(); refresh?.(); });
  useEffect(() => {
    // 页面顶部确认完成后，同步清理仍展开的版本列表中的待确认状态。
    if (decision.retryable && !decision.busy && matchingPending.length === 0) decision.reset();
  }, [decision.retryable, decision.busy, matchingPending]);
  const blocked = decision.busy || decision.conflict || decision.retryable || matchingPending.length > 0 || current.data?.revision === undefined;
  function chooseDefault(sourceTrackId: string | null) {
    if (!blocked && current.data?.revision !== undefined) void decision.run({
      kind: "default-source", recordingId: effectiveTrackId, sourceTrackId, expectedRevision: current.data.revision,
    });
  }
  function versionActions(track: SourceTrack): MenuAction[] {
    return [
      { label: tr("详情"), icon: "search", run: () => setDetails(track) },
      ...menuActions(track),
      ...(unlinkAllowed ? [{ label: tr("解除关联"), icon: "close", disabled: matchingPending.length > 0,
        run: () => setUnlink({ track, revision }) }] : []),
    ];
  }
  return <div className="track-versions-list" aria-label={tr("来源版本")} aria-busy={decision.busy}>
    {tracks.map((source) => {
      const track = { ...source, catalogArtists: parent.catalogArtists, catalogCoverPath: parent.catalogCoverPath,
        coverObjectId: source.coverObjectId ?? parent.coverObjectId,
        playbackSelection: { trackId: effectiveTrackId, forcedSourceTrackId: source.sourceTrackId } };
      const manual = manualId === track.sourceTrackId;
      return <div className="track-version" key={track.sourceTrackId} tabIndex={-1}
        onContextMenu={(event) => {
          event.preventDefault(); event.stopPropagation();
          setMenu({ track, x: event.clientX, y: event.clientY, origin: event.currentTarget });
        }}
        onKeyDown={(event) => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
            event.preventDefault(); event.stopPropagation();
            const origin = event.target as HTMLElement;
            const rect = origin.getBoundingClientRect();
            setMenu({ track, x: rect.left, y: rect.bottom, origin });
          }
        }}>
        <TrackCover track={track} />
        <div className="track-version-name">{track.displayName}
          {track.availability !== "available" && <small className="availability">{tr(trackAvailabilityMessage(track.availability))}</small>}
          <SourceDownloads track={track} />
        </div>
        {track.sourceTrackId === defaultId && <span className="track-version-default">
          {tr(manual ? "默认(手动)" : "默认")}
        </span>}
        <span>{sourceName(track.providerInstanceId)}</span>
        <TrackAudioFormat track={track} detailed />
        <span>{duration(track.durationMs)}</span>
        <TrackRowActions title={track.displayName} playLabel={tr("播放来源版本 {0}", { 0: track.displayName })}
          defaultAction={canChooseDefault ? { label: tr(manual ? "取消默认" : "设为默认版本"), active: manual,
            disabled: blocked, run: () => chooseDefault(manual ? null : track.sourceTrackId) } : undefined}
          play={() => playback.play(track)} playNext={() => playback.playNext([track])} playbackDisabled={track.availability !== "available"}
          menuExpanded={menu?.track.sourceTrackId === track.sourceTrackId} openMenu={(x, y, origin) => setMenu({ track, x, y, origin })} />
      </div>;
    })}
    {menu && <ContextMenu {...menu} label={menu.track.displayName} actions={versionActions(menu.track)} close={() => setMenu(null)} />}
    {canChooseDefault && <ErrorNotice error={current.error} retry={current.reload} />}
    <ErrorNotice error={decision.error} />
    {decision.retryable && <button className="text-button" disabled={decision.busy} onClick={() => void decision.run()}>{tr("重试")}</button>}
    {decision.conflict && <button className="text-button" onClick={() => { decision.reset(); current.reload(); refresh?.(); }}>{tr("刷新列表并重新选择")}</button>}
    {details && <TrackDetails key={`${details.providerInstanceId}-${details.sourceTrackId}`}
      track={details} close={() => setDetails(null)} />}
    {unlink && refresh && <UnlinkSong track={unlink.track} revision={unlink.revision} refresh={refresh} close={() => setUnlink(null)} />}
  </div>;
}

function UnlinkSong({ track, revision, refresh, close }: { track: SourceTrack; revision?: number; refresh: () => void; close: () => void }) {
  const services = useServices();
  const current = useResource(`unlink-revision-${revision}`, (signal) => revision === undefined
    ? new MatchingApi(services.client).revision(signal) : Promise.resolve({ revision }));
  const decision = useDecision(() => { refresh(); close(); });
  return <Modal title={tr("解除关联")} close={() => { if (!decision.busy) close(); }}>
    <p>{tr("解除后，此来源将在曲目列表中单独显示。原文件不会改变。")}</p>
    <p>{track.displayName}</p>
    <ErrorNotice error={current.error} retry={current.reload} />
    <ErrorNotice error={decision.error} />
    <div className="list-actions">
      {decision.conflict ? <button onClick={() => { refresh(); close(); }}>{tr("刷新列表并重新选择")}</button> :
        <button className="primary" disabled={decision.busy || !current.data} onClick={() => {
          if (current.data) void decision.run({ kind: "unlinks", sourceTrackId: track.sourceTrackId, expectedRevision: current.data.revision });
        }}>{decision.busy ? tr("正在保存…") : decision.retryable ? tr("重试") : tr("确认解除")}</button>}
      <button disabled={decision.busy} onClick={close}>{tr("取消")}</button>
    </div>
  </Modal>;
}
