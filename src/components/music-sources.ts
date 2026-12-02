import type { OnlineInstance } from "../api/content";
import type { ManagedInstance, ManagedPlugin } from "../api/directories";
import type { PluginIdentity, Provider } from "../api/types";
import { tr } from "../i18n";

export interface MusicSource {
  id: string;
  provider?: Provider;
  online?: OnlineInstance;
}

export function isDirectorySource(plugin: PluginIdentity) {
  return plugin.features?.includes("directory-source") === true;
}

export function directorySourceUnavailable(plugin: ManagedPlugin, instance: ManagedInstance) {
  if (instance.runtimeState !== "disabled") return null;
  const missing = plugin.missingPermissions ?? [];
  if (missing.length) {
    const detail = [tr("权限缺失"), ...missing.map(p => p.permission)];
    if (plugin.plugin.id === "musicfs.plugin.content.cd_album" &&
      missing.some(p => p.permission === "resource.directory.list" || p.permission === "resource.file.read")) {
      detail.push(tr("请检查本地文件读取插件的启用状态。"));
    }
    return detail.join(" · ");
  }
  if (instance.reason === "RESTART_REQUIRED") return tr("配置变更需要重启服务端后生效。");
  return tr(plugin.plugin.id === "musicfs.plugin.content.cd_album" ? "CD 抓轨实例已停用。" : "已禁用");
}

// 无法取得插件身份时，仍显示来源接口已经列出的实例。
export const isMusicSource = (source: { plugin?: PluginIdentity }) =>
  !source.plugin || source.plugin.type.includes("music-source");

export function musicSources(providers: readonly Provider[], online: readonly OnlineInstance[]): MusicSource[] {
  const sources = new Map<string, MusicSource>();
  for (const provider of providers)
    if (isMusicSource(provider)) sources.set(provider.id, { id: provider.id, provider });
  for (const instance of online)
    if (isMusicSource(instance)) sources.set(instance.instanceId, { id: instance.instanceId, online: instance });
  return [...sources.values()];
}
