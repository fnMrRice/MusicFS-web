import { useLayoutEffect, useRef, useState } from "react";
import { ApiError, errorMessage } from "../../api/client";
import { WorksApi, type Work } from "../../api/works";
import { useServices } from "../../app/services";
import { Modal } from "../../components/Modal";
import { ErrorNotice } from "../../components/ui";
import { tr } from "../../i18n";
import "./works.css";

function ConfirmRemoval<T>({ title, message, label, close, run, done }: {
  title: string; message: string; label: string; close: () => void;
  run: () => Promise<T>; done: (result: T) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const dismiss = () => { if (!pending.current) close(); };
  async function confirm() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await run();
      if (mounted.current) done(result);
    } catch (cause) {
      if (mounted.current) setError(errorMessage(cause));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return <Modal title={title} close={dismiss}>
    <p>{message}</p>
    <ErrorNotice error={error} />
    <div className="work-actions">
      <button type="button" disabled={busy} onClick={dismiss}>{tr("取消")}</button>
      <button type="button" className="primary" disabled={busy} onClick={() => void confirm()}>{label}</button>
    </div>
  </Modal>;
}

export function DeleteWorkDialog({ work, api, close, done }: {
  work: Work; api: WorksApi; close: () => void; done: () => void;
}) {
  const services = useServices();
  async function remove() {
    try {
      await api.remove(work.workId);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
    services.invalidateLibraries();
  }
  return <ConfirmRemoval title={tr("删除作品")} label={tr("确认删除")}
    message={tr("将《{0}》标记为已删除？作品会从作品库中隐藏，资料保留至清理数据库时。", { 0: work.title })}
    close={close} run={remove} done={done} />;
}

export function DatabaseCleanupSettings() {
  const { client } = useServices();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  return <section className="settings-card" aria-labelledby="database-cleanup-heading">
    <h3 id="database-cleanup-heading">{tr("数据库")}</h3>
    <p className="muted">{tr("清理已标记删除的作品资料，保留磁盘上的文件。")}</p>
    <button type="button" onClick={() => { setCount(null); setOpen(true); }}>{tr("清理数据库")}</button>
    {count !== null && <p role="status">{count === 0 ? tr("没有需要清理的已删除作品。")
      : tr("已清理 {0} 部作品。", { 0: count })}</p>}
    {open && <ConfirmRemoval title={tr("清理数据库")} label={tr("确认清理")}
      message={tr("永久清除数据库中所有已标记删除的作品资料？此操作无法撤销。")}
      close={() => setOpen(false)} run={() => new WorksApi(client).cleanupDeleted()}
      done={removed => { setCount(removed); setOpen(false); }} />}
  </section>;
}
