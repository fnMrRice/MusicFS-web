import type { ManagedPlugin } from "../api/directories";
import type { PermissionNode, PluginRuntimeValues } from "../api/types";
import { localizedPluginText } from "../components/source-name";
import { tr } from "../i18n";

function Provided({ nodes, locale, prefix = "" }: { nodes: PermissionNode[]; locale: string; prefix?: string }) {
  return <ul>{nodes.map(node => {
    const path = prefix + (typeof node === "string" ? node : node.name);
    const description = typeof node === "object" && node.description;
    return <li key={path}><code>{path}</code>{description && <> · {localizedPluginText(description.common, description, locale)}</>}
      {typeof node === "object" && !!node.children?.length && <Provided nodes={node.children} locale={locale} prefix={path + "."} />}
    </li>;
  })}</ul>;
}

export function ActualPermissions({ runtime }: { runtime?: PluginRuntimeValues }) {
  const grants = Object.entries(runtime?.permission ?? {});
  if (!grants.length) return null;
  return <details><summary>{tr("实际权限")}</summary><ul>{grants.map(([name, grant]) =>
    <li key={name}><code>{name}</code> · {tr(grant.granted ? "已授予" : "未授予")}
      {!!grant.scope?.length && <> · {grant.scope.join(", ")}</>}</li>)}</ul></details>;
}

export function PluginPermissions({ item, locale }: { item: ManagedPlugin; locale: string }) {
  const missing = item.missingPermissions ?? [];
  const provided = item.plugin?.permission?.provides ?? [];
  const requested = item.plugin?.permission?.requires ?? [];
  return <>
    {missing.length > 0 && <details className="plugin-permission-details"><summary>{tr("权限缺失")}</summary>
      <ul>{missing.map(m => <li key={m.permission}><code>{m.permission}</code>
        {m.providers?.length > 0 && <> · {m.providers.join(", ")}</>}</li>)}</ul></details>}
    {provided.length > 0 && <details><summary>{tr("提供的权限")}</summary><Provided nodes={provided} locale={locale} /></details>}
    {requested.length > 0 && <details><summary>{tr("请求的权限")}</summary><ul>{requested.map(requirement => {
      const name = typeof requirement === "string" ? requirement : requirement.name;
      const optional = typeof requirement === "object" && requirement.required === false;
      return <li key={name}><code>{name}</code> · {tr(optional ? "可选权限" : "必需")}</li>;
    })}</ul></details>}
    <ActualPermissions runtime={item.runtime} />
  </>;
}
