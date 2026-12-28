import { useEffect, useRef, useState } from "react";
import type { OnlineInstance, OnlineTrack } from "../../api/content";
import { useServices } from "../../app/services";
import { usePages } from "../../components/query";
import { Cover, duration, ErrorNotice, Icon } from "../../components/ui";
import { useSourceName } from "../../components/use-source-name";
import { externalLink } from "../../features/scrapers/fields";
import { tr } from "../../i18n";
import "./comment-version-search.css";

export interface CommentVersion { instance: OnlineInstance; track: OnlineTrack }

// 搜索结果和手选版本只在本次评论面板中有效，切换账号后重新选择。
export const searchScope = (instance: OnlineInstance) =>
  JSON.stringify([instance.instanceId, instance.accountId, instance.accountRevision]);

export function CommentVersionSearch({ instances, title, choose, back }: {
  instances: OnlineInstance[]; title: string; choose: (version: CommentVersion) => void; back: () => void;
}) {
  const sourceName = useSourceName();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState("");
  const [keyword, setKeyword] = useState(title);
  const [submitted, setSubmitted] = useState<{ query: string; scope: string; sequence: number } | null>(null);
  const source = instances.find(item => item.instanceId === selected) ?? instances[0];
  const query = keyword.trim();
  const tooLong = new TextEncoder().encode(query).length > 256;
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);
  const label = (instance: OnlineInstance) => {
    const name = sourceName(instance);
    return name === tr("未知来源") ? instance.name || instance.platform : name;
  };
  return <div className="comment-search" onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      back();
    }
  }}>
    <div className="comment-search-heading">
      <button onClick={back}><Icon name="back" size={16} />{tr("返回评论")}</button>
      {instances.length > 1 ? <select aria-label={tr("搜索来源")} value={source.instanceId}
        onChange={event => { setSelected(event.target.value); setSubmitted(null); }}>
        {instances.map(item => <option key={item.instanceId} value={item.instanceId}>{label(item)}</option>)}
      </select> : <span>{label(source)}</span>}
    </div>
    <form onSubmit={event => {
      event.preventDefault();
      if (!query || tooLong) return;
      setSubmitted(previous => ({ query, scope: searchScope(source), sequence: (previous?.sequence ?? 0) + 1 }));
    }}>
      <input ref={input} aria-label={tr("搜索关键词")} value={keyword} placeholder={tr("输入歌名或歌手")}
        onKeyDown={event => { if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault(); }}
        onChange={event => { setKeyword(event.target.value); setSubmitted(null); }} />
      <button className="primary" disabled={!query || tooLong}><Icon name="search" size={16} />{tr("搜索")}</button>
    </form>
    {tooLong ? <ErrorNotice error="关键词过长，请缩短后重试。" /> :
      submitted && submitted.scope === searchScope(source)
        ? <SearchResults key={submitted.sequence} instance={source} query={submitted.query} choose={choose} />
        : <p className="comment-empty"><Icon name="search" size={32} />{tr("搜索并选择版本，仅切换评论区。")}</p>}
  </div>;
}

function SearchResults({ instance, query, choose }: {
  instance: OnlineInstance; query: string; choose: (version: CommentVersion) => void;
}) {
  const { content } = useServices();
  const page = usePages(query, async (cursor, signal) => {
    const result = await content.search(instance.instanceId, query, cursor, signal);
    return { items: result.tracks, cursor: result.nextCursor };
  }, track => track.externalId);
  return <div className="comment-search-results">
    {page.items.map(track => <button type="button" key={track.externalId} className="comment-version"
      onClick={() => choose({ instance, track })}>
      <Cover src={externalLink(track.coverUrl ?? undefined)} />
      <span>
        <strong>{track.title}</strong>
        <small>{[track.artists.join(" / ") || tr("未知歌手"), track.album].filter(Boolean).join(" · ")}</small>
      </span>
      <small>{duration(track.durationMs)}</small>
      <Icon name="comments" size={17} />
    </button>)}
    {page.error ? <ErrorNotice error={page.error} retry={page.retry} /> :
      page.loading ? <p className="comment-empty" role="status">{tr("正在搜索…")}</p> :
      page.cursor ? <button className="comment-more" onClick={page.more}>{tr("加载更多")}</button> :
      !page.items.length && <p className="comment-empty" role="status">{tr("没有找到相关曲目")}</p>}
  </div>;
}
