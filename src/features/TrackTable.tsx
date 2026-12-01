import { usePagePlayback } from "../player/use-page-playback";
import { tr, useLocale, statusText } from "../i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SourceTrack, Provider } from "../api/types";
import { displaySource, tableRowKey, trackKey, trackTitle, type MusicTrack, type TrackItem } from "../api/music-catalog";
import { UnavailableMusicRow } from "./library/UnavailableMusicRow";
import { useServices, useStore } from "../app/services";
import { ErrorNotice } from "../components/ui";
import { ContextMenu, type MenuAction } from "../components/ContextMenu";
import { errorMessage } from "../api/client";
import { AddToPlaylist } from "./playlists/AddToPlaylist";
import { useSourceName } from "../components/use-source-name";
import { MergeSongs } from "./matching/MergeSongs";
import { TrackRow } from "./library/TrackRow";
import { TrackCredits } from "./library/TrackCredits";
import { MusicTrackMetadata } from "./scrapers/MusicTrackMetadata";
import { MergeMusicTracks } from "./library/MergeMusicTracks";
import { RecordingCover } from "./matching/RecordingCover";
import { useTrackSelection, type TrackPagination } from "./library/use-track-selection";
import { useTrackBatchActions } from "./library/use-track-batch-actions";
import type { TrackSelection } from "../api/track-selection";
import { withProviderAvailability } from "../library/track-availability";

import "./matching/matching.css";

interface MenuTarget {
  items: TrackItem[]; selection?: boolean; version?: SourceTrack; coverTrack?: SourceTrack;
}

export function TrackTable({
  tracks: sourceRows,
  providers = [],
  libraryProvider,
  queryKey,
  selectionKey = queryKey,
  complete = false,
  pagination,
  selectionScope,
  matchingRevision,
  onMatchingChange,
  refreshVersions = onMatchingChange,
  onSourceIgnored,
  toolbarActions,
  rowNotes,
  hideEmptyTable = false,
  albumScope,
}: {
  tracks: readonly TrackItem[];
  providers?: Provider[];
  libraryProvider?: string;
  queryKey: string;
  selectionKey?: string;
  complete?: boolean;
  pagination?: TrackPagination;
  selectionScope?: Omit<TrackSelection, "batch" | "sourceTrackIds" | "exclude">;
  matchingRevision?: number;
  onMatchingChange?: () => void;
  refreshVersions?: () => void;
  onSourceIgnored?: () => void;
  toolbarActions?: ReactNode;
  rowNotes?: ReadonlyMap<string, ReactNode>;
  hideEmptyTable?: boolean;
  albumScope?: { albumId: string; revision: number; reload: () => void };
}) {
  useLocale();
  const sourceName = useSourceName();
  const s = useServices();
  const playback = usePagePlayback();
  const cachedProviders = useStore(s.libraryApi.providerInstances);
  const providerMap = useMemo(() => new Map([...providers, ...cachedProviders].map((p) => [p.id, p])), [providers, cachedProviders]);
  const rows = useMemo(() => sourceRows.map((item) => "trackId" in item
    ? { ...item, selectedSource: item.selectedSource && withProviderAvailability(item.selectedSource, providerMap) }
    : withProviderAvailability(item, providerMap)), [sourceRows, providerMap]);
  const entries = rows.map((item) => ({
    item, source: displaySource(item), credits: <TrackCredits track={item} libraryProvider={libraryProvider} />,
  }));
  const tracks = entries.map(({ source }) => source).filter((item) => item !== null);
  const matchingPending = useStore(s.matchingDecisions.pending);
  const favorites = useStore(s.favorites);
  const [add, setAdd] = useState<{items: TrackItem[]; selection?: TrackSelection} | null>(null);
  const [cover, setCover] = useState<SourceTrack | null>(null);
  const [metadata, setMetadata] = useState<{ trackId: string; bySource: boolean; mode: "search" | "edit" } | null>(null);
  const [merge, setMerge] = useState<{ tracks: SourceTrack[]; revision?: number; selection?: TrackSelection } | null>(null);
  const [albumMerge, setAlbumMerge] = useState<MusicTrack[] | null>(null);
  const [message, setMessage] = useState("");
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [ignoring, setIgnoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuTarget & { row: string; x: number; y: number; origin: HTMLElement } | null>(null);
  const selectionComplete = pagination ? !pagination.loading && !pagination.hasMore && !pagination.error : complete;
  const selection = useTrackSelection(selectionKey, rows, selectionComplete, pagination, setError);
  const batch = useTrackBatchActions(selectionKey, selection.state, rows, setMessage, setError);
  const busy = selection.busy || batch.busy;
  const sources = (items: TrackItem[]) => items.map(displaySource).filter((item) => item !== null);
  // 曲目目录含无来源条目，必须按曲目身份分页；来源列表可使用服务端批量范围。
  const batchScope = rows.some((item) => "trackId" in item) ? undefined : selectionScope;
  function runSelected(action: (items: TrackItem[]) => void, bulk?: (value: TrackSelection) => void) {
    selection.run(action, batchScope && bulk ? (exclude) => bulk({ ...batchScope, batch: true, exclude }) : undefined);
  }
  const addSelected = () => runSelected((items) => setAdd({items}), (value) => setAdd({items: selection.chosen, selection: value}));
  const feedbackKey = useRef(queryKey);
  feedbackKey.current = queryKey;
  const check = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setMessage("");
    setError(null);
    setMenu(null);
    setCover(null);
    setMetadata(null);
    setAdd(null);
    setMerge(null);
    setAlbumMerge(null);
  }, [queryKey]);
  useEffect(() => { void s.favorites.load(); }, [s]);
  const chosen = selection.chosen;
  const chosenSources = chosen.map(displaySource).filter((t) => t !== null);
  useEffect(() => {
    if (check.current) check.current.indeterminate = selection.indeterminate;
  }, [selection.indeterminate]);
  const playable = tracks.filter((t) => t.availability === "available");
  function enqueue(items: SourceTrack[]) {
    playback.enqueue(items);
    setMessage(
      `已将 ${items.filter((t) => t.availability === "available").length} 首可用曲目加入队列`,
    );
  }
  async function favorite(items: TrackItem[], value: boolean) {
    const key = queryKey;
    setFavoriteBusy(true);
    setError(null);
    setMessage("");
    const results = await Promise.allSettled(items.map((track) => s.favorites.setFavorite(track, value)));
    setFavoriteBusy(false);
    if (feedbackKey.current !== key) return;
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") setError(errorMessage(failure.reason));
    else setMessage(value ? "已收藏" : "已取消收藏");
  }
  const favoriteDisabled = busy || favoriteBusy || favorites.pending.length > 0 || favorites.loading || !favorites.loaded;
  async function ignoreSource(source: SourceTrack) {
    const key = queryKey;
    setIgnoring(true);
    setError(null);
    try {
      await s.setSourceIgnored(source.sourceTrackId, true);
      if (feedbackKey.current === key) onSourceIgnored?.();
    } catch (cause) {
      if (feedbackKey.current === key) setError(errorMessage(cause));
    } finally {
      setIgnoring(false);
    }
  }
  function menuActions(target: MenuTarget): MenuAction[] {
    const menuItems = target.selection ? selection.chosen : target.items;
    const singleTrack = !target.version && (!target.selection || !selection.needsComplete) && menuItems.length === 1 ? menuItems[0] : null;
    function openTrackMetadata(mode: "search" | "edit") {
      if (singleTrack) setMetadata({ trackId: trackKey(singleTrack), bySource: !("trackId" in singleTrack), mode });
    }
    const menuSources = target.version ? [target.version] : menuItems.map(displaySource);
    const menuPlayable = menuSources.filter((track): track is SourceTrack => track?.availability === "available");
    const menuFavorite = (!target.selection || !selection.needsComplete) && menuItems.every((track) => s.favorites.has(trackKey(track)));
    function runMenu(action: (items: TrackItem[]) => void, bulk?: (value: TrackSelection) => void) {
      if (target.selection) runSelected(action, bulk ?? ((value) => batch.resolve(value, action)));
      else action(target.version ? [target.version] : menuItems);
    }
    const menuCanPlay = menuPlayable.length > 0 || (target.selection && selection.needsComplete);
    return [
      { label: tr("播放"), icon: "play", disabled: busy || !menuCanPlay, reason: !menuCanPlay ? tr("暂无可播放曲目") : undefined,
        run: () => runMenu((items) => playback.playSelection(sources(items))) },
      { label: tr("下一首播放"), icon: "next", disabled: busy || !menuCanPlay, reason: !menuCanPlay ? tr("暂无可播放曲目") : undefined,
        run: () => runMenu((items) => { playback.playNext(sources(items).filter((track) => track.availability === "available")); setMessage("已设为下一首播放"); }) },
      { label: tr("添加到播放列表"), icon: "queue", disabled: busy || !menuCanPlay, reason: !menuCanPlay ? tr("暂无可播放曲目") : undefined,
        run: () => runMenu((items) => enqueue(sources(items))) },
      ...(!target.version ? [
        { label: tr(menuFavorite ? "取消收藏" : "收藏"), icon: "heart", disabled: favoriteDisabled,
          run: () => target.selection ? runSelected((items) => void favorite(items, !menuFavorite), (value) => batch.favorite(value, !menuFavorite)) : void favorite(target.items, !menuFavorite) },
        { label: tr("添加到歌单"), icon: "plus", disabled: busy, run: () => target.selection ? addSelected() : setAdd({ items: target.items }) },
      ] : []),
      ...(singleTrack ? [
        { label: tr("搜索在线资料"), icon: "search", run: () => openTrackMetadata("search") },
        { label: tr("编辑曲目元数据"), icon: "settings", run: () => openTrackMetadata("edit") },
      ] : []),
      ...(target.coverTrack ? [{ label: tr("选择封面"), icon: "album", run: () => setCover(target.coverTrack!) }] : []),
      ...(target.version && libraryProvider !== undefined ? [{
        label: tr("忽略来源"), icon: "close", disabled: ignoring, run: () => void ignoreSource(target.version!),
      }] : []),
    ];
  }
  return (
    <>
      <div className="list-actions">
        {selection.hasSelection ? (
          <>
            <strong>{selection.label}</strong>
            <button disabled={busy || (!chosenSources.some((t) => t.availability === "available") && !selection.needsComplete)} onClick={() => runSelected((items) => enqueue(sources(items)), (value) => batch.resolve(value, enqueue))}>{tr("加入队列")}</button>
            <button disabled={busy} onClick={addSelected}>{tr("添加到歌单")}</button>
            {albumScope && <button disabled={busy || matchingRevision === undefined || chosen.length < 2 && !selection.needsComplete}
              onClick={() => runSelected(items => { if (items.every(item => "trackId" in item)) setAlbumMerge(items); })}>{tr("合并歌曲")}</button>}
            {onMatchingChange && !albumScope && <button disabled={busy || (chosen.length < 2 && !selection.needsComplete) || chosenSources.length !== chosen.length || matchingPending.length > 0}
              onClick={() => runSelected((items) => setMerge({ tracks: sources(items), revision: matchingRevision }),
                (value) => setMerge({ tracks: chosenSources, revision: matchingRevision, selection: value }))}>{tr("合并歌曲")}</button>}
            <button disabled={favoriteDisabled} onClick={() => runSelected((items) => void favorite(items, true), (value) => batch.favorite(value, true))}>
              {tr("收藏")}
            </button>
            <button
              className="text-button"
              onClick={selection.clear}
            >
              {tr("清空选择")}
            </button>
          </>
        ) : (
          <>
            <button
              className="primary"
              disabled={!complete || !playable.length}
              title={
                !complete
                  ? tr("完整结果读取结束后可播放全部；也可以勾选曲目播放")
                  : undefined
              }
              onClick={() => playback.play(playable[0], playable)}
            >
              {tr("播放全部")}
            </button>
            <button
              disabled={!complete || !playable.length}
              onClick={() => enqueue(playable)}
            >
              {tr("加入队列")}
            </button>
          </>
        )}
        <div className="list-actions-end">
          {toolbarActions}
          <select
              aria-label={tr("曲目排序")}
              disabled
              title={tr("等待服务端提供完整查询排序能力")}
            >
              <option>{tr("默认顺序")}</option>
          </select>
        </div>
      </div>
      {selection.busy && <p className="loading" role="status">{tr("正在读取全部选中曲目…")}</p>}
      {batch.busy && <p className="loading" role="status">{tr("正在处理选中曲目…")}</p>}
      {message && (
        <p className="feedback" role="status">
          {statusText(message)}
        </p>
      )}
      <ErrorNotice error={error && error !== favorites.error ? error : null} />
      <ErrorNotice error={favorites.error} retry={() => void s.favorites.load(true)} />
      {(!hideEmptyTable || rows.length > 0) && <div className="table-wrap">
        <table className="tracks">
          <thead>
            <tr>
              <th>
                <input
                  ref={check}
                  type="checkbox"
                  aria-label={tr("全选曲目")}
                  title={tr("选择当前列表的全部曲目，包括尚未加载的曲目")}
                  checked={selection.all}
                  disabled={!rows.length}
                  onChange={selection.toggleAll}
                />
              </th>
              <th className="row-number">#</th>
              <th>{tr("曲名")}</th>
              <th>{tr("歌手")}</th>
              <th>{tr("专辑")}</th>
              {libraryProvider === undefined && <th>{tr("来源")}</th>}
              <th>{tr("格式")}</th>
              <th>{tr("时长")}</th>
              <th>
                <span className="sr-only">{tr("操作")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map(({ item, source: t, credits }, i) => t ? (
              <TrackRow
                key={tableRowKey(item)}
                track={t}
                note={rowNotes?.get(tableRowKey(item))}
                credits={credits}
                localizedTitles={"trackId" in item ? item.localizedTitles : undefined}
                number={i + 1}
                provider={libraryProvider === undefined ? sourceName(
                  providers.find((p) => p.id === t.providerInstanceId) ??
                    t.providerInstanceId,
                ) : undefined}
                checked={selection.isSelected(tableRowKey(item))}
                toggle={() => selection.toggle(tableRowKey(item))}
                enqueue={() => enqueue([t])}
                isFavorite={s.favorites.has(trackKey(item))}
                favoriteDisabled={favoriteDisabled}
                toggleFavorite={() => void favorite([item], !s.favorites.has(trackKey(item)))}
                menuExpanded={menu?.row === tableRowKey(item)}
                openMenu={(x, y, origin) => {
                  const items = selection.isSelected(tableRowKey(item)) ? chosen : [item];
                  setMenu({ row: tableRowKey(item), items, selection: selection.isSelected(tableRowKey(item)), coverTrack: items.length === 1 && !selection.needsComplete && t.recordingId ? t : undefined, x, y, origin });
                }}
                versionMenuActions={(track) => menuActions({ items: [item], version: track })}
                matchingRevision={matchingRevision}
                refreshVersions={refreshVersions}
                unlink={!!onMatchingChange}
              />
            ) : "trackId" in item && <UnavailableMusicRow key={tableRowKey(item)} track={item} number={i + 1} checked={selection.isSelected(tableRowKey(item))} toggle={() => selection.toggle(tableRowKey(item))}
              credits={credits} note={rowNotes?.get(tableRowKey(item))} showSource={libraryProvider === undefined}
              isFavorite={s.favorites.has(item.trackId)} favoriteDisabled={favoriteDisabled}
              favorite={() => void favorite([item], !s.favorites.has(item.trackId))} menuExpanded={menu?.row === tableRowKey(item)}
              openMenu={(x, y, origin) => setMenu({ row: tableRowKey(item), items: selection.isSelected(tableRowKey(item)) ? chosen : [item], selection: selection.isSelected(tableRowKey(item)), x, y, origin })} />)}
          </tbody>
        </table>
      </div>}
      {menu && <ContextMenu {...menu} label={menu.selection ? selection.label : menu.items.length > 1
        ? tr("已选择 {0} 首", { 0: menu.items.length }) : trackTitle(menu.items[0])}
        close={() => setMenu(null)} actions={menuActions(menu)} />}
      {metadata && <MusicTrackMetadata {...metadata} close={() => setMetadata(null)} applied={onMatchingChange} />}
      {cover?.recordingId && <RecordingCover recordingId={cover.recordingId} tracks={cover.versions ?? [cover]} close={() => setCover(null)}
        changed={(result) => s.recordingCoverChanged(result.recordingId, result.coverObjectId, result.candidates.map((candidate) => candidate.sourceTrackId))} />}
      {add && <AddToPlaylist tracks={add.items} selection={add.selection} close={() => setAdd(null)} />}
      {merge && onMatchingChange && <MergeSongs tracks={merge.tracks} revision={merge.revision} selection={merge.selection}
        close={() => setMerge(null)} refresh={() => { selection.clear(); onMatchingChange(); }} />}
      {albumMerge && albumScope && matchingRevision !== undefined && <MergeMusicTracks albumId={albumScope.albumId} albumRevision={albumScope.revision}
        matchingRevision={matchingRevision} tracks={albumMerge} close={() => setAlbumMerge(null)}
        applied={() => { setAlbumMerge(null); selection.clear(); albumScope.reload(); }} />}
    </>
  );
}
