import { tr, useLocale } from "../i18n";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router-dom";
import { useServices } from "../app/services";
import { useResource } from "../components/query";
import {
  Empty,
  ErrorNotice,
  IconButton,
  Sentinel,
} from "../components/ui";
import { TrackTable } from "./TrackTable";
import { useSourceName } from "../components/use-source-name";
import { Candidates } from "./matching/Candidates";
import { MatchingRecovery } from "./matching/MatchingRecovery";
import { BulkMergeButton } from "./matching/BulkMerge";
import { CategoryBrowser, categoryKinds } from "./library/CategoryBrowser";
import { NewMusicTrack } from "./library/NewMusicTrack";
import { ContextMenu } from "../components/ContextMenu";
import { IgnoredMusic } from "./library/IgnoredMusic";

export function Library() {
  const [params, setParams] = useSearchParams();
  if (params.get("ignoredOnly") === "true" && (params.get("category") || "全部曲目") === "全部曲目") {
    return <IgnoredMusic provider={params.get("source") || "all"} back={() => {
      const next = new URLSearchParams(params);
      next.delete("ignoredOnly");
      setParams(next);
    }} />;
  }
  return <LibraryCatalog />;
}

function LibraryCatalog() {
  useLocale();
  const s = useServices();
  const sourceName = useSourceName();
  const [params, setParams] = useSearchParams();
  const provider = params.get("source") || "all";
  const requestedCategory = params.get("category") || "全部曲目";
  const category = Object.hasOwn(categoryKinds, requestedCategory) ? requestedCategory : "全部曲目";
  const providers = useResource("providers", (signal) =>
    s.libraryApi.providers(signal),
  );
  const state = useMemo(() => s.library(provider), [s, provider]);
  const subscribe = useMemo(
    () => (listener: () => void) => {
      state.onChange = listener;
      return () => {
        state.onChange = null;
      };
    },
    [state],
  );
  const snapshot = useSyncExternalStore(subscribe, () => state.snapshot);
  const [revision, setRevision] = useState(0);
  const [candidates, setCandidates] = useState(false);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<{ origin: HTMLElement; x: number; y: number } | null>(null);
  useEffect(() => {
    if (category !== "全部曲目") return;
    if (!state.snapshot.revision) void state.select(provider);
    else void state.refresh();
    return () => state.cancel();
  }, [provider, state, category]);
  const refresh = () => {
    setRevision((v) => v + 1);
    providers.reload();
    void state.refresh();
  };
  return (
    <section aria-label={tr("音乐文件")}>
      <div className="tabs" aria-label={tr("曲目分类")}>
        {["全部曲目", "歌手", "专辑", "流派", "文件夹"].map((c) => (
          <button
            key={c}
            aria-pressed={category === c}
            className={category === c ? "active" : ""}
            onClick={() => {
              const next = new URLSearchParams(params);
              next.set("category", c);
              next.delete("categoryId");
              next.delete("unknownCategory");
              next.delete("categoryQuery");
              next.delete("ignoredOnly");
              setParams(next);
            }}
          >
            {tr(c)}
          </button>
        ))}
      </div>
      {category !== "全部曲目" ? (
        <CategoryBrowser kind={categoryKinds[category]} provider={provider} providers={providers.data ?? []}
          providerError={providers.error} reloadProviders={providers.reload} />
      ) : (
        <>
          <div className="filters">
            <select
              aria-label={tr("来源")}
              value={provider}
              onChange={(e) => {
                const next = new URLSearchParams(params);
                next.set("source", e.target.value);
                setParams(next);
              }}
            >
              <option value="all">{tr("全部来源")}</option>
              {providers.data?.map((p) => (
                <option value={p.id} key={p.id}>
                  {sourceName(p)}
                </option>
              ))}
            </select>
            <select
              aria-label={tr("格式筛选")}
              disabled
              title={tr("等待服务端提供全库格式筛选")}
            >
              <option>{tr("全部格式")}</option>
            </select>
            <label className="check-label" title={tr("请在我的收藏中查看已收藏曲目")}>
              <input type="checkbox" disabled />
              {tr("仅收藏")}
            </label>
            <label
              className="check-label"
              title={tr("等待服务端提供全库可播放过滤")}
            >
              <input type="checkbox" disabled />
              {tr("仅可播放")}
            </label>
            <IconButton icon="more" label={tr("{0} 的更多操作", { 0: tr("全部曲目") })} aria-haspopup="menu"
              aria-expanded={!!menu} onClick={event => {
                const origin = event.currentTarget;
                const { left, bottom } = origin.getBoundingClientRect();
                setMenu({ origin, x: left, y: bottom });
              }} />
            {menu && <ContextMenu {...menu} label={tr("全部曲目")} close={() => setMenu(null)}
              actions={[{ label: tr("显示已忽略音乐"), icon: "music", run: () => {
                const next = new URLSearchParams(params);
                next.set("ignoredOnly", "true");
                setParams(next);
              } }]} />}
            <div className="filter-end">
              <button onClick={() => setCreating(true)}>{tr("新建曲目")}</button>
              {snapshot.matchingRevision !== undefined && <BulkMergeButton />}
              {snapshot.matchingRevision !== undefined && <button onClick={() => setCandidates(true)}>{tr("重复识别")}</button>}
              <input
                placeholder={tr("搜索当前列表")}
                aria-label={tr("搜索当前列表")}
                disabled
                title={tr("等待服务端提供全库关键词查询")}
              />
              <IconButton
                icon="refresh"
                label={tr("刷新列表")}
                onClick={refresh}
              />
            </div>
          </div>
          <ErrorNotice error={providers.error} retry={providers.reload} />
          <MatchingRecovery />
          {snapshot.items.length > 0 && (
            <TrackTable
              tracks={snapshot.items}
              libraryProvider={provider}
              providers={providers.data ?? []}
              queryKey={`${provider}:${revision}`}
              selectionKey={`${provider}:${revision}:${snapshot.revision}:${snapshot.matchingRevision ?? ""}`}
              matchingRevision={snapshot.matchingRevision}
              onMatchingChange={snapshot.matchingRevision !== undefined ? refresh : undefined}
              complete={
                !snapshot.cursor && !snapshot.loading && !snapshot.error
              }
              pagination={{ loading: snapshot.loading, hasMore: !!snapshot.cursor, error: snapshot.error, more: () => state.more() }}
              selectionScope={{ providerInstanceId: provider === "all" ? undefined : provider, groupBy: "recording",
                libraryRevision: snapshot.revision ?? undefined, matchingRevision: snapshot.matchingRevision }}
            />
          )}
          <ErrorNotice
            error={snapshot.error}
            retry={() => {
              if (snapshot.cursor) void state.more();
              else refresh();
            }}
          />
          {snapshot.loading && (
            <div className="loading" role="status">
              {tr("正在加载…")}
            </div>
          )}
          {!snapshot.loading && !snapshot.items.length && !snapshot.error && (
            <Empty title={tr("音乐库还很安静")}>
              {tr("将音乐目录接入服务并完成扫描后，曲目会出现在这里。")}
              <p>
                <button onClick={refresh}>{tr("刷新音乐库")}</button>
              </p>
            </Empty>
          )}
          <Sentinel
            active={!!snapshot.cursor && !snapshot.loading && !snapshot.error}
            load={() => {
              void state.more();
            }}
          />
        </>
      )}
      {candidates && <Candidates close={() => setCandidates(false)} refresh={refresh} />}
      {creating && <NewMusicTrack close={() => setCreating(false)} saved={() => {
        setCreating(false);
        if (provider !== "all") {
          const next = new URLSearchParams(params);
          next.delete("source");
          setParams(next);
        }
      }} />}
    </section>
  );
}
