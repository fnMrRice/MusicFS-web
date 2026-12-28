import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../../api/client";
import type { PluginSnapshot } from "../../api/directories";
import { WorkPackagesApi, type CDDirectoryInfo, type PackageLocation, type PackageSource } from "../../api/work-packages";
import { useServices } from "../../app/services";
import { useResource } from "../../components/query";
import { directoryProfile, directorySourceUnavailable } from "../../components/music-sources";
import { ErrorNotice, Icon } from "../../components/ui";
import { tr } from "../../i18n";
import { LocalDirectories } from "../directories/LocalDirectories";
import "./packages/packages.css";

function rememberedLocation(key: string): PackageLocation | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && ["providerInstanceId", "rootId", "path"].every(field => typeof value[field] === "string" && value[field])) {
      return { providerInstanceId: value.providerInstanceId, rootId: value.rootId, path: value.path };
    }
  } catch { /* 存储不可用时仍可选择目录。 */ }
  return null;
}

function DirectoryPicker({ api, sources, initial, choose, cancel }: {
  api: WorkPackagesApi; sources: PackageSource[]; initial: PackageLocation | null;
  choose: (value: PackageLocation) => void; cancel: () => void;
}) {
  const [location, setLocation] = useState<PackageLocation>(() => initial ?? {
    providerInstanceId: sources[0].providerInstanceId, rootId: sources[0].roots[0].id, path: ".",
  });
  const source = sources.find(item => item.providerInstanceId === location.providerInstanceId)!;
  const root = source.roots.find(item => item.id === location.rootId)!;
  const key = JSON.stringify(location);
  const listing = useResource(`cd-draft-directories:${key}`, async (signal) => ({
    key, directory: await api.directories(location, signal),
  }));
  const directory = listing.data?.key === key ? listing.data.directory : null;
  function browse(path: string) { setLocation({ ...location, path }); }
  return <div>
    <div className="package-selectors">
      <label>{tr("本地来源")}<select value={source.providerInstanceId} onChange={event => {
        const next = sources.find(item => item.providerInstanceId === event.target.value)!;
        setLocation({ providerInstanceId: next.providerInstanceId, rootId: next.roots[0].id, path: "." });
      }}>{sources.map(item => <option key={item.providerInstanceId} value={item.providerInstanceId}>{item.name}</option>)}</select></label>
      <label>{tr("来源根目录")}<select value={root.id} onChange={event => setLocation({ ...location, rootId: event.target.value, path: "." })}>
        {source.roots.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
    </div>
    <p className="package-current-path">{tr("当前目录：{0}", { 0: location.path === "." ? root.name : location.path })}</p>
    <button type="button" disabled={location.path === "."} onClick={() => browse(location.path.includes("/")
      ? location.path.slice(0, location.path.lastIndexOf("/")) : ".")}>{tr("上一级目录")}</button>
    <ErrorNotice error={listing.error} retry={listing.reload} />
    {listing.loading && <p role="status">{tr("正在读取目录…")}</p>}
    {directory && <ul className="package-directory-picker">
      {directory.directories.map(item => <li key={item.path}>
        <button type="button" aria-label={tr("进入目录 {0}", { 0: item.name })} onClick={() => browse(item.path)}>
          <Icon name="folder" />{item.name}
        </button>
      </li>)}
    </ul>}
    <div className="work-actions">
      <button type="button" disabled={!directory} onClick={() => choose(location)}>{tr("选择当前目录")}</button>
      <button type="button" onClick={cancel}>{tr("取消选择")}</button>
    </div>
  </div>;
}

export function CDDraftLocation({ pluginId, onLocation, onInspect, disabled, onBusyChange }: {
  pluginId: string;
  onLocation: (value: PackageLocation | null) => void; onInspect: (value: CDDirectoryInfo) => void;
  disabled: boolean; onBusyChange: (busy: boolean) => void;
}) {
  const { client } = useServices();
  const api = useMemo(() => new WorkPackagesApi(client), [client]);
  const storageKey = `musicfs:${encodeURIComponent(new URL(client.url(""), window.location.href).href)}:cd-draft-location`;
  const [restore, setRestore] = useState(() => rememberedLocation(storageKey));
  const sources = useResource("cd-draft-sources", (signal) => api.sources(signal));
  const plugins = useResource("cd-draft-plugins", signal => client.request<PluginSnapshot>("/admin/plugins", { signal }));
  // 插件清单只决定配置入口，目录选择与恢复始终以服务端授权的抓轨来源为准。
  const cd = plugins.data?.items.find(plugin => plugin.plugin.id === pluginId);
  const profile = cd && directoryProfile(cd.plugin, pluginId);
  const instances = cd && profile?.cdRips ? cd.instances.filter(instance => !directorySourceUnavailable(cd, instance, profile)) : [];
  const [managingId, setManagingId] = useState<string | null>(null);
  const managing = instances.find(instance => instance.instanceId === managingId);
  const [selected, setSelected] = useState<PackageLocation | null>(null);
  const [picking, setPicking] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inspection = useRef<AbortController | null>(null);
  const callbacks = useRef({ onLocation, onInspect, onBusyChange });
  callbacks.current = { onLocation, onInspect, onBusyChange };
  const busy = Boolean(restore) || reading;
  useEffect(() => { callbacks.current.onBusyChange(busy); }, [busy]);
  useEffect(() => () => { inspection.current?.abort(); }, []);
  useEffect(() => {
    if (!selected || !sources.data || sources.data.some(source => source.providerInstanceId === selected.providerInstanceId &&
      source.roots.some(root => root.id === selected.rootId))) return;
    setSelected(null);
    callbacks.current.onLocation(null);
  }, [selected, sources.data]);
  useEffect(() => {
    if (!restore || (!sources.data && !sources.error)) return;
    const source = sources.data?.find(item => item.providerInstanceId === restore.providerInstanceId);
    if (!source?.roots.some(root => root.id === restore.rootId)) { setRestore(null); return; }
    const controller = new AbortController();
    void api.directories(restore, controller.signal).then(result => {
      if (!controller.signal.aborted && result.path === restore.path) {
        setSelected(restore);
        callbacks.current.onLocation(restore);
      }
    }).catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); })
      .finally(() => { if (!controller.signal.aborted) setRestore(null); });
    return () => controller.abort();
  }, [api, restore, sources.data, sources.error]);

  function stopInspection() {
    inspection.current?.abort(); inspection.current = null;
    setReading(false); setError(null);
  }
  function select(value: PackageLocation | null) {
    stopInspection(); setRestore(null); setPicking(false);
    setSelected(value); onLocation(value);
    try {
      if (value) localStorage.setItem(storageKey, JSON.stringify(value));
      else localStorage.removeItem(storageKey);
    } catch { /* 即使浏览器无法保存位置，本次选择仍然有效。 */ }
  }
  async function inspect() {
    if (!selected || inspection.current) return;
    const controller = new AbortController();
    inspection.current = controller; setReading(true); setError(null);
    try {
      const result = await api.inspect({ ...selected, kind: "cd_dump" }, controller.signal);
      if (!controller.signal.aborted) callbacks.current.onInspect(result);
    } catch (reason) { if (!controller.signal.aborted) setError(errorMessage(reason)); }
    finally {
      if (!controller.signal.aborted) { inspection.current = null; setReading(false); }
    }
  }
  const available = sources.data?.filter(source => source.roots.length) ?? [];
  let folderNotice = "";
  if (plugins.data) {
    if (!cd?.instances.length || !profile?.cdRips) {
      if (sources.data && !available.length) folderNotice = tr("服务端没有配置 CD 抓轨实例。");
    } else if (!instances.length) folderNotice = directorySourceUnavailable(cd,
      cd.instances.find(i => i.reason === "RESTART_REQUIRED") ?? cd.instances[0], profile) ?? "";
    else if (sources.data && !available.length) folderNotice = tr("尚未配置 CD 抓轨目录。");
  }
  const source = available.find(item => item.providerInstanceId === selected?.providerInstanceId);
  const root = source?.roots.find(item => item.id === selected?.rootId);
  const path = selected && root ? [source?.name, root.name, ...(selected.path === "." ? [] : [selected.path])].join(" / ") : "";
  return <fieldset disabled={disabled} className="cd-draft-location">
    <legend>{tr("专辑目录")}</legend>
    <ErrorNotice error={sources.error} retry={sources.reload} />
    {sources.loading && <span role="status">{tr("正在读取本地来源…")}</span>}
    <ErrorNotice error={plugins.error} retry={plugins.reload} />
    {folderNotice && <span className="muted">{folderNotice}</span>}
    {path && <span className="package-current-path">{path}</span>}
    {picking && available.length > 0 ? <DirectoryPicker api={api} sources={available} initial={root ? selected : null} choose={select}
      cancel={() => setPicking(false)} /> : <div className="work-actions">
      <button type="button" disabled={!available.length || !!restore} onClick={() => { stopInspection(); setPicking(true); }}>{tr("选择目录")}</button>
      {selected && <button type="button" onClick={() => select(null)}>{tr("清除目录")}</button>}
      <button type="button" disabled={!selected || reading} onClick={() => void inspect()}>{tr("自动配置")}</button>
      {instances.map(instance => <button key={instance.instanceId} type="button" onClick={() => {
        stopInspection(); setManagingId(instance.instanceId);
      }}>{instances.length === 1 ? tr("设置抓轨目录") : tr("设置抓轨目录：{0}", { 0: instance.name })}</button>)}
    </div>}
    {reading && <span role="status">{tr("正在读取专辑资料…")}</span>}
    <ErrorNotice error={error} />
    {managing && profile && <div onSubmit={event => event.stopPropagation()}>
      <LocalDirectories key={managing.instanceId} instance={managing} profile={profile} close={() => { setManagingId(null); sources.reload(); }} />
    </div>}
  </fieldset>;
}
