import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { WorksApi, type ContentType, type WorkFilters } from "../../api/works";
import { useServices, useStore } from "../../app/services";
import { usePages } from "../../components/query";
import { Empty, ErrorNotice, IconButton } from "../../components/ui";
import { tr, useLocale } from "../../i18n";
import { WorkEditor } from "./WorkEditor";
import { createWorkLabel, useLibraryTypes } from "./navigation";
import { WorkCollection } from "./WorkCollection";
import "./works.css";

export default function Works() {
  const [params] = useSearchParams();
  const types = useLibraryTypes();
  const id = params.get("contentType");
  if (!id) return <Navigate to="/library" replace />;
  if (types.error) return <ErrorNotice error={types.error} retry={types.reload} />;
  if (types.loading && !types.data) return <p role="status">{tr("正在加载…")}</p>;
  const type = types.data?.find((item) => item.id === id && item.library);
  if (!type) return <Navigate to="/library" replace />;
  return <WorkList key={id} type={type} />;
}

function WorkList({ type }: { type: ContentType }) {
  useLocale();
  const services = useServices();
  const { workView } = useStore(services.preferences);
  const api = useMemo(() => new WorksApi(services.client), [services]);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filters: WorkFilters = { contentType: type.id, q: params.get("q") || "", tag: params.get("tag") || "" };
  const [queryText, setQueryText] = useState(filters.q ?? "");
  const [tagText, setTagText] = useState(filters.tag ?? "");
  useEffect(() => { setQueryText(filters.q ?? ""); setTagText(filters.tag ?? ""); }, [filters.q, filters.tag]);
  const pages = usePages(`works:${JSON.stringify(filters)}`, async (after, signal) => {
    const result = await api.list(filters, after, signal);
    return { items: result.items, cursor: result.nextAfter };
  }, (work) => work.workId);
  const [creating, setCreating] = useState(false);
  const sectionQuery = new URLSearchParams({ contentType: type.id });
  const detailPath = (id: string) => `/works/${encodeURIComponent(id)}?${sectionQuery}`;
  const filtered = Boolean(filters.q || filters.tag);
  return <section className="works-page" aria-label={tr(type.name)}>
    <form className="work-filters" onSubmit={(event) => {
      event.preventDefault();
      const next = new URLSearchParams(sectionQuery);
      if (queryText.trim()) next.set("q", queryText.trim());
      if (tagText.trim()) next.set("tag", tagText.trim());
      setParams(next);
    }}>
      <label>{tr("作品关键词")}<input name="q" value={queryText} onChange={(event) => setQueryText(event.target.value)} maxLength={256} /></label>
      <label>{tr("标签筛选")}<input name="tag" value={tagText} onChange={(event) => setTagText(event.target.value)} maxLength={64} /></label>
      <div className="work-filter-controls">
        <button type="submit">{tr("筛选")}</button>
        <div className="collection-view-switch" role="group" aria-label={tr("作品视图")}>
          {([
            ["masonry", "masonry", "瀑布流视图"],
            ["list", "queue", "列表视图"],
            ["cards", "grid", "卡片视图"],
          ] as const).map(([mode, icon, label]) => <IconButton key={mode} icon={icon} label={tr(label)}
            aria-pressed={workView === mode} onClick={() => services.preference({ workView: mode })} />)}
        </div>
      </div>
      <div className="work-list-actions">
        <button type="button" onClick={pages.reload}>{tr("刷新列表")}</button>
        <button type="button" className="primary" onClick={() => setCreating(true)}>{tr(createWorkLabel(type.id) ?? "新建作品")}</button>
      </div>
    </form>
    <WorkCollection items={pages.items} type={type} mode={workView} detailPath={detailPath} api={api} refresh={pages.reload} />
    <ErrorNotice error={pages.error} retry={pages.retry} />
    {pages.loading && <p role="status">{tr("正在加载…")}</p>}
    {!pages.loading && !pages.error && !pages.items.length && <Empty
      title={tr(filtered ? "还没有符合条件的作品" : "作品库还没有作品")} icon={type.library?.icon ?? "album"}>
      {tr(filtered ? "可以调整筛选条件，或新建一份作品资料。" : "新建第一份作品资料，记录标题、参与者与编号。")}
    </Empty>}
    {pages.cursor && <button className="work-more" disabled={pages.loading} onClick={pages.more}>{tr("加载更多作品")}</button>}
    {creating && <WorkEditor api={api} type={type}
      close={() => setCreating(false)} refresh={pages.reload}
      saved={(work) => { setCreating(false); navigate(detailPath(work.workId)); }} />}
  </section>;
}
