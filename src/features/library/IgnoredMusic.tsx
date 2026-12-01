import { useState } from "react";
import { errorMessage } from "../../api/client";
import { useServices, useStore } from "../../app/services";
import { usePages } from "../../components/query";
import { Empty, ErrorNotice, Sentinel } from "../../components/ui";
import { useSourceName } from "../../components/use-source-name";
import { tr } from "../../i18n";

export function IgnoredMusic({ provider, back }: { provider: string; back: () => void }) {
  const services = useServices();
  const sourceName = useSourceName();
  const revision = useStore(services.libraryInvalidation);
  const pages = usePages(`ignored:${provider}:${revision}`, async (after, signal) => {
    const page = await services.musicCatalog.tracks({ providerInstanceId: provider, ignoredOnly: true }, after, signal);
    return { items: page.items, cursor: page.nextAfter };
  }, track => track.trackId);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function restore(id: string) {
    setPending(id);
    setError(null);
    try {
      await services.setSourceIgnored(id, false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }
  return <section aria-label={tr("已忽略的音乐")}>
    <nav className="category-breadcrumbs" aria-label={tr("分类路径")}>
      <button type="button" onClick={back}>{tr("全部曲目")}</button>
      <span aria-current="page">{tr("已忽略的音乐")}</span>
    </nav>
    {provider !== "all" && <p className="muted">{sourceName(provider)}</p>}
    <ErrorNotice error={error} />
    {pages.items.length > 0 && <div className="table-wrap">
      <table className="tracks ignored-music" aria-label={tr("已忽略的音乐")}>
        <thead><tr><th>{tr("曲名")}</th><th>{tr("来源版本")}</th><th>{tr("来源")}</th><th>{tr("操作")}</th></tr></thead>
        <tbody>{pages.items.flatMap(track => track.selectedSource?.versions?.map(source =>
          <tr key={source.sourceTrackId}>
            <td>{track.title}</td><td>{source.displayName}</td><td>{sourceName(source.providerInstanceId)}</td>
            <td><button type="button" disabled={pending !== null} onClick={() => void restore(source.sourceTrackId)}>
              {tr("取消忽略")}
            </button></td>
          </tr>) ?? [])}</tbody>
      </table>
    </div>}
    <ErrorNotice error={pages.error} retry={pages.retry} />
    {pages.loading && <p className="loading" role="status">{tr("正在加载…")}</p>}
    {!pages.loading && !pages.error && !pages.items.length && <Empty title={tr("暂无已忽略的音乐")} />}
    <Sentinel active={!!pages.cursor && !pages.loading && !pages.error} load={pages.more} />
  </section>;
}
