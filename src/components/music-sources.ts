import type { OnlineInstance } from "../api/content";
import type { PluginIdentity, Provider } from "../api/types";

export interface MusicSource {
  id: string;
  provider?: Provider;
  online?: OnlineInstance;
}

export function isDirectorySource(plugin: PluginIdentity) {
  return plugin.features?.includes("directory-source") === true;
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
