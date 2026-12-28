import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, errorMessage } from "../../api/client";
import { commentLimit, validDraft, type CommentPage, type CommentSort, type CommentSource, type TrackComment } from "../../api/comments";
import { useServices } from "../../app/services";
import { usePages } from "../../components/query";
import { ErrorNotice, Icon, IconButton } from "../../components/ui";
import { tr, useLocale } from "../../i18n";
import { CommentAvatar, CommentRows } from "./CommentRows";

const uncertain = new Set(["NETWORK_ERROR", "TIMEOUT", "TEMPORARY_FAILURE", "OUTCOME_UNKNOWN",
  "INVALID_RESPONSE", "UPSTREAM_UNAVAILABLE", "PROTOCOL_MISMATCH"]);
const stale = new Set(["PLATFORM_AUTH_REQUIRED", "RESOURCE_CHANGED", "AUTH_REQUIRED"]);
function postingError(cause: unknown) {
  if (cause instanceof ApiError) {
    if (uncertain.has(cause.code))
      return "发送结果未知，请先查看最新评论。";
    if (cause.code === "RESOURCE_CHANGED") return "账号已变更，请刷新评论后再发送。";
    if (cause.code === "RISK_CONTROL" || cause.code === "ACCESS_DENIED") return "平台暂时限制了评论，请稍后再试。";
  }
  return errorMessage(cause);
}

interface Props { source: CommentSource; sending: boolean; onSending: (sending: boolean) => void; searchButton: ReactNode }
export function CommentThread({ source, sending, onSending, searchButton }: Props) {
  const { locale } = useLocale();
  const { comments } = useServices();
  const [sort, setSort] = useState<CommentSort>("hot");
  const [info, setInfo] = useState<CommentPage | null>(null);
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState<TrackComment | null>(null);
  const [failure, setFailure] = useState("");
  const [sent, setSent] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const write = useRef<AbortController | null>(null);
  const account = info?.account;
  const page = usePages(sort, async (cursor, signal) => {
    let result: CommentPage;
    try {
      result = await comments.list(source, sort, cursor, signal);
    } catch (cause) {
      if (!signal.aborted && cause instanceof ApiError && stale.has(cause.code)) {
        setInfo(null);
        setDraft("");
        setReply(null);
        setFailure("");
      }
      throw cause;
    }
    if (!signal.aborted) {
      if (!cursor) {
        setNeedsRefresh(false);
        setFailure("");
      }
      if (info && (account?.accountId !== result.account?.accountId || account?.revision !== result.account?.revision)) {
        setDraft("");
        setReply(null);
        setFailure("");
        if (cursor) {
          setInfo(null);
          throw new ApiError("CURSOR_EXPIRED", "Comment account changed");
        }
      }
      if (reply && !result.canReply) {
        setDraft("");
        setReply(null);
      }
      setInfo(result);
    }
    return { items: result.items, cursor: result.nextCursor || null };
  }, item => item.id);

  useEffect(() => () => {
    write.current?.abort();
    onSending(false);
  }, [onSending]);
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSent(false), 4000);
    return () => clearTimeout(timer);
  }, [sent]);
  useEffect(() => { if (reply) editor.current?.focus(); }, [reply]);

  const text = draft.trim();
  const length = Array.from(draft).length;
  const invalid = !!text && !validDraft(draft);
  const canSend = (reply ? info?.canReply : info?.canPost) && !!text && !invalid &&
    !sending && !page.loading && !page.error && !needsRefresh && !!account;
  function read(order: CommentSort) {
    scroller.current?.scrollTo({ top: 0, behavior: "instant" });
    if (sort !== order) setSort(order);
    else page.reload();
  }
  async function send() {
    if (!canSend || !account || write.current) return;
    const controller = new AbortController();
    write.current = controller;
    onSending(true);
    setFailure("");
    setSent(false);
    try {
      await comments.send(source, account, text, reply?.id, controller.signal);
      if (controller.signal.aborted) return;
      setDraft("");
      setReply(null);
      setSent(true);
      read("latest");
    } catch (cause) {
      if (!controller.signal.aborted) {
        setFailure(postingError(cause));
        setNeedsRefresh(cause instanceof ApiError && (stale.has(cause.code) || uncertain.has(cause.code)));
      }
    } finally {
      write.current = null;
      if (!controller.signal.aborted) onSending(false);
    }
  }

  return <>
    <div className="comment-toolbar">
      <button aria-pressed={sort === "hot"} disabled={sending} onClick={() => read("hot")}>{tr("热门")}</button>
      <button aria-pressed={sort === "latest"} disabled={sending} onClick={() => read("latest")}>{tr("最新")}</button>
      {searchButton}
      <span>{info && tr("共 {0} 条", { 0: info.total.toLocaleString(locale) })}</span>
      <IconButton icon="refresh" label={tr("刷新评论")} disabled={sending || page.loading} onClick={() => read(sort)} />
    </div>
    <div className="comment-scroll" ref={scroller} tabIndex={0} onScroll={event => {
      const area = event.currentTarget;
      if (page.cursor && !sending && !page.loading && !page.error && area.scrollHeight - area.scrollTop - area.clientHeight < 100) page.more();
    }}>
      {!!page.items.length && info && <CommentRows items={page.items} onReply={info.canReply ? setReply : undefined} sending={sending} />}
      {page.error ? <ErrorNotice error={page.error} retry={info ? page.retry : page.reload} />
        : page.loading ? <p className="comment-empty" role="status">{tr("正在加载…")}</p>
        : page.cursor ? <button className="comment-more" disabled={sending} onClick={page.more}>{tr("加载更多")}</button>
        : !page.items.length && <div className="comment-empty" role="status">
            <Icon name="comments" size={36} />{tr("暂无评论")}
          </div>}
    </div>
    {sent && <div role="status" className="comment-sent">{tr("评论已发送")}</div>}
    {account && (info.canPost || (info.canReply && reply)) && <form className="comment-composer" aria-busy={sending}
      onSubmit={event => { event.preventDefault(); void send(); }}>
      <CommentAvatar name={account.displayName || account.accountId} url={account.avatarUrl} current />
      <div className="comment-compose-box">
        <div className="comment-compose-label">
          <span>{tr("以 {0} 发布", { 0: account.displayName || account.accountId })}</span>
          {reply && <><span>{tr("回复 @{0}", { 0: reply.author.name })}</span>
            <IconButton icon="close" label={tr("取消回复")} disabled={sending} onClick={() => setReply(null)} /></>}
        </div>
        <div className="comment-input">
          <textarea ref={editor} aria-label={tr("写评论")} placeholder={tr("写下你的评论…")} rows={2}
            value={draft} disabled={sending} aria-invalid={invalid}
            onChange={event => { setDraft(event.target.value); if (!needsRefresh) setFailure(""); }}
            onKeyDown={event => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }} />
          <div className="comment-actions">
            <span className={invalid ? "over-limit" : ""}>{length}/{commentLimit}</span>
            <button type="submit" className="primary" disabled={!canSend}>{sending ? tr("发送中…") : tr("发送")}</button>
          </div>
        </div>
        <ErrorNotice error={invalid && length <= commentLimit ? "请移除制表符等控制字符。" : failure} />
      </div>
    </form>}
  </>;
}
