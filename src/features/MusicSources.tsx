import { useServices, useStore } from "../app/services";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { ManagedPlugin, PluginSnapshot } from "../api/directories";
import { LocalDirectories, type DirectoryAction } from "./directories/LocalDirectories";
import { LocalMusicSource } from "./directories/LocalMusicSource";
import { useResource } from "../components/query";
import { ErrorNotice } from "../components/ui";
import { useSourceName } from "../components/use-source-name";
import { directoryProfile, directorySourceUnavailable, musicSources } from "../components/music-sources";
import { tr, useLocale } from "../i18n";
import { pluginName } from "../components/source-name";
import { useLibraryTypes } from "./works/navigation";
import { PlatformAccount } from "./accounts/PlatformAccounts";
import { Link } from "react-router-dom";

export function useSettingsSources() {
  const s = useServices();
  const plugins = useResource("settings-plugins", (signal) => s.client.request<PluginSnapshot>("/admin/plugins", { signal }));
  const online = useResource("platform-account-instances", (signal) => s.content.online(signal));
  const cdPluginId = useLibraryTypes().data?.find(type => type.id === "cd_album")?.pluginId;
  return { plugins, online, cdPluginId };
}

export type SettingsSources = ReturnType<typeof useSettingsSources>;

export function MusicSources({ plugins, online, cdPluginId }: SettingsSources) {
  const { locale } = useLocale();
  const s = useServices();
  const [query, setQuery] = useSearchParams();
  const previous = useRef<ManagedPlugin[]>([]);
  if (!plugins.loading) previous.current = plugins.data?.items ?? [];
  const local = previous.current.flatMap(plugin => {
    const profile = directoryProfile(plugin.plugin, cdPluginId);
    if (!profile) return [];
    return plugin.instances.map(instance => ({ ...instance, plugin: plugin.plugin, profile,
      unavailable: directorySourceUnavailable(plugin, instance, profile) }));
  });
  const chosen = local.find((instance) => instance.instanceId === query.get("directories"));
  const [directoryAction, setDirectoryAction] = useState<DirectoryAction>({ type: "add" });
  function choose(id: string | null, action: DirectoryAction = { type: "add" }) {
    setDirectoryAction(action);
    const next = new URLSearchParams(query);
    if (id) next.set("directories", id); else next.delete("directories");
    setQuery(next, { replace: true });
  }
  const sourceName = useSourceName();
  const providers = useResource("settings-providers", (signal) => s.libraryApi.providers(signal));
  // 刷新插件列表时保留在线账号组件及其正在进行的登录流程。
  const instances = useStore(s.content.onlineInstances);
  const sources = new Map(musicSources(providers.data ?? [], instances).map((source) => [source.id, source]));
  function localSource(instance: typeof local[number], name: string) {
    return instance.unavailable ? <section key={instance.instanceId} aria-label={name}>
      <h4>{name}</h4><p className="muted">{instance.unavailable}</p>
    </section> : <LocalMusicSource key={instance.instanceId} instance={instance} name={name}
      manage={(action) => choose(instance.instanceId, action)} />;
  }

  return <div className="settings-card">
    <ErrorNotice error={providers.error} retry={providers.reload} />
    <ErrorNotice error={online.error} retry={online.reload} />
    <ErrorNotice error={plugins.error} retry={plugins.reload} />
    {(providers.loading || online.loading) && <p>{tr("正在读取来源…")}</p>}
    {[...sources].map(([id, source]) => source.online
      ? source.online.authentication === "anonymous"
        ? <section key={id} aria-label={sourceName(source.online)} style={{ marginBlock: 20 }}>
          <h4>{sourceName(source.online)}</h4>
          <p>{tr("匿名访问公开内容，无需平台登录。")}</p>
          <Link to={`/search?source=${encodeURIComponent(id)}`}>{tr("打开链接或编号")}</Link>
        </section>
        : <PlatformAccount key={id} instance={source.online} />
      : local.some((instance) => instance.instanceId === id)
        ? localSource(local.find((instance) => instance.instanceId === id)!, sourceName(source.provider!))
        : <section key={id} aria-label={sourceName(source.provider!)} style={{ marginBlock: 20 }}>
        <h4>{sourceName(source.provider!)}</h4>
        <p className="muted">{tr(source.provider!.availability === "available" ? "可用" : "暂不可用")}</p>
      </section>)}
    {local.filter((instance) => !sources.has(instance.instanceId)).map((instance) => localSource(instance, pluginName(instance.plugin, locale)))}
    {!providers.loading && !online.loading && !sources.size && !local.length && !providers.error && !online.error &&
      <p className="muted">{tr("暂无音乐来源")}</p>}
    {chosen && !chosen.unavailable && <LocalDirectories key={chosen.instanceId} instance={chosen} profile={chosen.profile} action={directoryAction}
      close={() => choose(null)} />}
  </div>;
}
