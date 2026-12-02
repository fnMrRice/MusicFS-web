import { useState } from "react";
import type { ManagedPlugin, PluginOperation } from "../api/directories";
import { errorMessage, randomRequestId } from "../api/client";
import { useServices } from "../app/services";
import { Modal } from "../components/Modal";
import { pluginName } from "../components/source-name";
import { ErrorNotice } from "../components/ui";
import { tr } from "../i18n";

export function PluginStateChange({ plugin, plugins, revision, locale, close, reload }: {
  plugin: ManagedPlugin; plugins: ManagedPlugin[]; revision: string; locale: string; close: () => void; reload: () => void;
}) {
  const { client } = useServices();
  const [key] = useState(randomRequestId);
  const [operation, setOperation] = useState<PluginOperation>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enabled = !plugin.configuredEnabled;
  async function save() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const result = await client.request<PluginOperation>(`/admin/plugins/${encodeURIComponent(plugin.plugin.id)}/state`, {
        method: "PUT", body: { enabled }, ifMatch: revision, idempotencyKey: key,
      });
      setOperation(result); reload();
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  const action = tr(enabled ? "启用插件" : "禁用插件");
  return <Modal title={action + " · " + pluginName(plugin.plugin, locale)} close={() => { if (!busy) close(); }}>
    <p>{tr(operation ? "状态已保存，重启服务端后生效。" : "配置变更需要重启服务端后生效。")}</p>
    {operation?.affectedPlugins?.length ? <><p>{tr("以下插件也将在重启后禁用。")}</p>
      <ul>{operation.affectedPlugins.map(id => {
        const affected = plugins.find(p => p.plugin.id === id);
        return <li key={id}>{affected && <>{pluginName(affected.plugin, locale)} · </>}<code>{id}</code></li>;
      })}</ul></> : null}
    <ErrorNotice error={error} />
    <div className="list-actions">{!operation && <button type="button" disabled={busy} onClick={() => void save()}>{action}</button>}
      <button type="button" disabled={busy} onClick={close}>{tr(operation ? "关闭" : "取消")}</button></div>
  </Modal>;
}
