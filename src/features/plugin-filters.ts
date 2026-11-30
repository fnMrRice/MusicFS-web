import type { PluginSnapshot } from "../api/directories";
import { tr } from "../i18n";

type Plugin = PluginSnapshot["items"][number];

const purposeLabels: Record<string, string> = {
  "music-source": "音乐源",
  "directory-source": "目录来源",
  "content-type": "内容类型",
  "resource-acquisition": "资源获取",
  "audio-codec": "音频编解码",
  "audio-processing": "音频处理",
  "audio-dsp": "DSP",
  "audio-analysis": "音频分析",
  metadata: "元数据",
  scraper: "刮削插件",
  database: "数据库",
  "audio-decryption": "音频解密",
  decode: "音频解码",
};

export function pluginPurposes(plugin: Plugin): string[] {
  const features = plugin.plugin?.features ?? [];
  if (plugin.role === "scraper" || plugin.instances.some((item) => item.role === "scraper"))
    return [...new Set([...features, "scraper"])];
  return features.length ? [...new Set(features)] : [""];
}

export function pluginScrapedFields(plugin: Plugin): string[] {
  if (!pluginPurposes(plugin).includes("scraper")) return [];
  return [...new Set([...(plugin.builtin?.capabilities ?? []),
    ...plugin.instances.filter((item) => item.role === "scraper").flatMap((item) => item.capabilities ?? [])])];
}

export function pluginPurposeLabel(purpose: string): string {
  if (!purpose) return tr("未分类");
  return Object.hasOwn(purposeLabels, purpose) ? tr(purposeLabels[purpose]) : purpose;
}

export function matchesPlugin(plugin: Plugin, purposes: ReadonlySet<string>, query: string): boolean {
  if (purposes.size && !pluginPurposes(plugin).some((purpose) => purposes.has(purpose))) return false;
  const search = query.trim().toLowerCase();
  if (!search) return true;
  const names = [plugin.pluginId, plugin.plugin?.name, ...Object.values(plugin.plugin?.localizedNames ?? {})];
  return names.some((name) => name?.toLowerCase().includes(search));
}
