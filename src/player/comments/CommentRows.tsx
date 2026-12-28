import { memo, useState } from "react";
import type { TrackComment } from "../../api/comments";
import { Icon } from "../../components/ui";
import { tr, useLocale } from "../../i18n";

export function CommentAvatar({ name, url, current = false }: { name: string; url?: string; current?: boolean }) {
  const [failed, setFailed] = useState("");
  return <span className="comment-avatar">
    {url && url !== failed ? <img src={url} key={url} alt={current ? name : ""} width={36} height={36}
      loading={current ? "eager" : "lazy"} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(url)} />
      : <span aria-hidden="true">{Array.from(name.trim())[0] || <Icon name="user" size={18} />}</span>}
  </span>;
}

export const CommentRows = memo(function CommentRows({ items, onReply, sending }: {
  items: TrackComment[]; onReply?: (item: TrackComment) => void; sending: boolean;
}) {
  const { locale } = useLocale();
  const date = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return <ol className="comment-list">{items.map(item => <li key={item.id}>
    <CommentAvatar name={item.author.name} url={item.author.avatarUrl} />
    <div className="comment-body">
      <div className="comment-byline">
        <strong dir="auto">{item.author.name}</strong>
        <time dateTime={new Date(item.timeMs).toISOString()}>{date.format(item.timeMs)}</time>
      </div>
      <p dir="auto">{item.content}</p>
      {item.replyTo && <blockquote dir="auto"><bdi>@{item.replyTo.name}</bdi> {item.replyTo.content}</blockquote>}
      <div className="comment-reactions">
        <span title={tr("{0} 个赞", { 0: item.likeCount })}><Icon name="like" size={14} />{item.likeCount.toLocaleString(locale)}</span>
        {onReply && <button disabled={sending} onClick={() => onReply(item)}>
          <Icon name="reply" size={15} />{tr("回复")}
        </button>}
      </div>
    </div>
  </li>)}</ol>;
});
