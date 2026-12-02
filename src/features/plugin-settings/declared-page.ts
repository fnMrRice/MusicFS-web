import type { ManagedPlugin } from "../../api/directories";
import type { PluginField, PluginSettings } from "../../api/plugin-settings";
import type { PluginSettingDeclaration } from "../../api/types";

const controls: Record<PluginSettingDeclaration["type"], PluginField["type"]> = {
  text: "text", decimal: "number", number: "number", option: "checkbox", selection: "select", multiselection: "multiselect",
  directoryList: "directoryList",
};

// 元数据定义控件，当前部署值单独来自 runtime。保存修订与任务操作通过设置接口取得。
export function declaredPage(item?: ManagedPlugin): PluginSettings | null {
  if (!item?.runtime || !item.plugin) return null;
  const identity = item.plugin;
  const field = (f: PluginSettingDeclaration, readOnly: boolean): PluginField => ({
    key: f.id, type: controls[f.type], label: f.name.common, localizedLabels: f.name,
    description: f.description.common, localizedDescriptions: f.description, defaultValue: f.default,
    readOnly, step: f.type === "number" ? 1 : undefined,
    options: f.selections?.map(value => ({ value, label: value })),
  });
  const fields = [...(identity.preference ?? []).map(f => field(f, false)), ...(identity.configuration ?? []).map(f => field(f, true))];
  if (!fields.length) return null;
  return {
    pluginId: item.pluginId, revision: 0, values: { ...item.runtime.preference, ...item.runtime.configuration },
    schema: { fields, revision: "", actions: [], title: identity.name.common, localizedTitles: identity.name },
  };
}
