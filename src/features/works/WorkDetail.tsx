import { OriginName } from "../../player/use-page-playback";
import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { WorksApi } from "../../api/works";
import { useServices } from "../../app/services";
import { useResource } from "../../components/query";
import { ErrorNotice } from "../../components/ui";
import { tr, useLocale } from "../../i18n";
import { WorkEditor } from "./WorkEditor";
import { DeleteWorkDialog } from "./WorkRemoval";
import { WorkCover } from "./WorkCover";
import { useLibraryTypes, workListPath } from "./navigation";
import { WorkPackages } from "./packages/WorkPackages";
import { WorkScraping } from "../scrapers/WorkScraping";
import "./works.css";

export default function WorkDetail() {
  useLocale();
  const { id = "" } = useParams();
  const [query, setQuery] = useSearchParams();
  const services = useServices();
  const api = useMemo(() => new WorksApi(services.client), [services]);
  const resource = useResource(`work:${id}`, (signal) => api.get(id, signal));
  const types = useLibraryTypes();
  const [editing, setEditing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const navigate = useNavigate();
  const work = resource.data?.workId === id ? resource.data : null;
  const type = types.data?.find((item) => item.id === work?.contentType);
  const initialKind = work?.contentType === "cd_album" ? "cd_dump" : "directory";
  const back = type?.library ? workListPath(type.id) : "/library";
  if (type?.library && query.get("contentType") !== type.id) {
    const canonical = new URLSearchParams(query);
    canonical.set("contentType", type.id);
    return <Navigate to={{ search: canonical.toString() }} replace />;
  }
  return <section className="works-page" aria-label={tr("作品详情")}>
    <Link className="button" to={back}>{tr("返回作品库")}</Link>
    <ErrorNotice error={resource.error} retry={resource.reload} />
    <ErrorNotice error={types.error} retry={types.reload} />
    {resource.loading && <p role="status">{tr("正在加载…")}</p>}
    {work && <>
      <div className="work-heading">
        <div className="work-detail-title">
          {work.coverPath && <WorkCover work={work} icon={type?.library?.icon ?? "album"} />}
          <div>
            <p className="work-type">{tr(type?.name ?? work.contentType)}</p><h2>{work.title}</h2>
            {type?.library?.trackListOptional && <p className="muted">{tr(work.showInTrackList ? "曲目已在曲目列表中显示" : "曲目仅在本专辑中显示")}</p>}
          </div>
        </div>
        <div className="work-actions">
          <button disabled={!type || types.loading} onClick={() => setEditing(true)}>{tr("编辑作品资料")}</button>
          <button onClick={() => { setEditing(false); resource.reload(); types.reload(); }}>{tr("刷新资料")}</button>
          {type?.library && <button onClick={() => setDeletingId(work.workId)}>{tr("删除作品")}</button>}
        </div>
      </div>
      {!types.loading && !type && <p className="notice">{tr("此作品的内容类型当前不可用，已有资料可以阅读，编辑暂不可用。")}</p>}
      <div className="work-detail-grid">
        <section className="work-panel"><h3>{tr("作品简介")}</h3>
          <p className="work-description">{work.description || tr("尚未填写简介。")}</p>
          {!!work.tags.length && <div className="work-tags">{work.tags.map((tag) => type?.library
            ? <Link key={tag} to={workListPath(type.id, tag)}>{tag}</Link> : <span key={tag}>{tag}</span>)}</div>}
        </section>
        <div>
          <section className="work-panel"><h3>{tr("作品署名")}</h3>
            {work.credits.length ? <dl>{work.credits.map((credit, index) => <div key={index}>
              <dt>{type?.creditRoles.find((role) => role.id === credit.role)?.name ?? credit.role}</dt>
              <dd>{credit.name}</dd>
            </div>)}</dl> : <p className="muted">{tr("尚未填写署名。")}</p>}
          </section>
          <section className="work-panel"><h3>{tr("外部编号")}</h3>
            {work.externalIds.length ? <dl>{work.externalIds.map((external, index) => <div key={index}>
              <dt>{type?.externalIdNamespaces.find((namespace) => namespace.id === external.namespace)?.name ?? external.namespace}</dt>
              <dd>{external.value}</dd>
            </div>)}</dl> : <p className="muted">{tr("尚未填写编号。")}</p>}
          </section>
        </div>
      </div>
      <WorkScraping key={`scrape-${work.workId}`} work={work} editable={!!type && !types.loading} refresh={resource.reload} />
      <OriginName value={work.title}><WorkPackages key={work.workId} workId={work.workId} editable={!!type && !types.loading} initialKind={initialKind}
        autoImport={query.get("import") === "1"} importOpened={() => {
          const next = new URLSearchParams(query); next.delete("import"); setQuery(next, { replace: true });
        }} /></OriginName>
      {editing && type && <WorkEditor api={api} type={type} work={work}
        close={() => setEditing(false)} refresh={resource.reload}
        saved={() => { setEditing(false); resource.reload(); }} />}
      {deletingId === work.workId && <DeleteWorkDialog key={work.workId} api={api} work={work}
        close={() => setDeletingId(null)} done={() => navigate(back, { replace: true })} />}
    </>}
  </section>;
}
