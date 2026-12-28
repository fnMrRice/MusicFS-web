import { memo, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { commentSourceKey, type CommentSource, type CommentTarget } from "../../api/comments";
import type { SourceTrack } from "../../api/types";
import { useServices, useStore } from "../../app/services";
import { useResource } from "../../components/query";
import { TrackCover } from "../../components/TrackCover";
import { Cover, ErrorNotice, Icon, IconButton } from "../../components/ui";
import { useSourceName } from "../../components/use-source-name";
import { externalLink } from "../../features/scrapers/fields";
import { tr, useLocale } from "../../i18n";
import { CommentThread } from "./CommentThread";
import "./comments.css";

export const CommentPanel = memo(function CommentPanel({ id, target, track }: {
  id: string; target: CommentTarget; track: SourceTrack | null;
}) {
  useLocale();
  const s = useServices();
  const instances = useStore(s.content.onlineInstances);
  const sourceName = useSourceName();
  const panel = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState("");
  const [sending, setSending] = useState(false);
  const info = target === "playing" ? track! : target.track;
  const title = info.title || ("displayName" in info ? info.displayName : "");
  const label = [title, info.artists?.join(" / ")].filter(Boolean).join(" · ");
  const options = useResource("comment-sources", signal => target === "playing"
    ? s.comments.sources(track!.sourceTrackId, signal) : Promise.resolve([target.source]));
  const sources = options.data ?? [];
  const selected = sources.find(source => commentSourceKey(source) === selection) ?? sources[0];
  const instance = instances.find(item => item.instanceId === selected?.instanceId);
  const close = () => s.commentTarget.set(null);
  const name = (source: CommentSource) => {
    const localized = sourceName(source.instanceId);
    const alias = localized === tr("未知来源") ? source.name || source.platform : localized;
    return sources.some(other => other !== source && other.instanceId === source.instanceId)
      ? `${alias} · ${source.externalId}` : alias;
  };

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = panel.current!;
    dialog.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || document.querySelector("dialog:modal")) return;
      if (!dialog.querySelector('[aria-busy="true"].comment-composer')) s.commentTarget.set(null);
    };
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || event.target.closest(".player, dialog:modal")) return;
      if (!dialog.querySelector("textarea")?.value) s.commentTarget.set(null);
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
      if (document.activeElement === document.body) previous?.focus({ preventScroll: true });
    };
  }, [s]);

  return <div className="player-panels comment-panel-wrap">
    <div ref={panel} className="player-panel comment-panel" data-panel="comments" id={id}
      role="dialog" aria-label={tr("评论")} tabIndex={-1}>
      <div className="comment-heading">
        {target === "playing" ? <TrackCover track={track} /> : <Cover src={externalLink(target.track.coverUrl ?? undefined)} />}
        <div className="comment-track">
          <h2>{tr("评论")}</h2>
          <span title={label}>{label}</span>
        </div>
        {sources.length > 1
          ? <select aria-label={tr("评论来源")} disabled={sending} value={commentSourceKey(selected)}
              onChange={event => setSelection(event.target.value)}>
              {sources.map(source => <option key={commentSourceKey(source)} value={commentSourceKey(source)}>{name(source)}</option>)}
            </select>
          : selected && <span className="comment-source" title={name(selected)}>{name(selected)}</span>}
        <IconButton icon="close" label={tr("关闭面板")} onClick={close} disabled={sending} />
      </div>
      {options.loading ? <p className="comment-empty" role="status">{tr("正在读取来源…")}</p> :
        options.error ? <ErrorNotice error={options.error} retry={options.reload} /> :
        !selected ? <div className="comment-empty" role="status">
          <Icon name="comments" size={36} />{tr("这首歌暂无可用的评论来源。")}
          <button onClick={options.reload}>{tr("刷新评论")}</button>
        </div> : selected.availability !== "available" ? <div className="comment-empty">
          <Icon name="comments" size={36} />
          {selected.availability === "loginRequired" ?
            <><span>{tr("请登录此音乐平台后查看评论。")}</span><Link className="button" to="/settings?tab=sources" onClick={close}>{tr("前往设置")}</Link></>
            : <><span>{tr("来源暂时离线，请稍后重试。")}</span><button onClick={options.reload}>{tr("重试")}</button></>}
        </div> : <CommentThread source={selected} sending={sending} onSending={setSending}
          key={JSON.stringify([commentSourceKey(selected), instance?.accountId, instance?.accountRevision])} />}
    </div>
  </div>;
});
