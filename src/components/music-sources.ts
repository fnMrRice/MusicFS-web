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

export function directoryProfile(plugin: PluginIdentity, cdPluginId?: string) {
  if (!isDirectorySource(plugin)) return null;
  if (cdPluginId && plugin.id === cdPluginId) return {
    cdRips: true, scanOnSave: false,
    manageLabel: "设置抓轨目录",
    pendingHint: "请从本地文件读取插件的可读目录中选择抓轨目录。",
    rootsLabel: "本地文件读取插件的可读目录",
    emptyRoots: "请在本地文件读取插件的配置中添加可读目录。",
    emptyNotice: null, addHint: null,
  };
  // 内容类型尚未加载或加载失败时，避免把抓轨目录当成普通音乐目录自动扫描。
  const scanOnSave = !!cdPluginId || plugin.type?.includes("content-type") === false;
  if (plugin.id === "musicfs.plugin.source.localfiles") {
    const hint = "请在本地文件读取插件的配置中添加可读目录。远端位置在对应读取插件 YAML 的 locations 中配置。";
    return {
      cdRips: false, scanOnSave,
      manageLabel: "管理音乐目录",
      pendingHint: hint, rootsLabel: "资源位置", emptyRoots: hint, emptyNotice: hint,
      addHint: "请选择本地可读目录或远端资源位置下的音乐目录。",
    };
  }
  return {
    cdRips: false, scanOnSave,
    manageLabel: "管理音乐目录",
    pendingHint: "请从允许访问的目录中选择音乐目录。",
    rootsLabel: "允许访问的目录",
    emptyRoots: "没有允许访问的目录，请在服务端配置目录访问权限。",
    emptyNotice: null, addHint: "只能选择服务端允许访问的目录或其子目录。这里显示的是服务端的文件夹。",
  };
}
export type DirectoryProfile = NonNullable<ReturnType<typeof directoryProfile>>;

export function directorySourceUnavailable(plugin: ManagedPlugin, instance: ManagedInstance, profile: DirectoryProfile) {
  const missing = plugin.missingPermissions ?? [];
  if (missing.length) {
    const detail = [tr("权限缺失"), ...missing.map(p => p.permission)];
    if (profile.cdRips &&
      missing.some(p => p.permission === "resource.directory.list" || p.permission === "resource.file.read")) {
      detail.push(tr("请检查本地文件读取插件的启用状态。"));
    }
    return detail.join(" · ");
  }
  if (instance.runtimeState !== "disabled" && plugin.configuredEnabled !== false) return null;
  if (instance.reason === "RESTART_REQUIRED") return tr("配置变更需要重启服务端后生效。");
  return tr(profile.cdRips ? "CD 抓轨实例已停用。" : "已禁用");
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
