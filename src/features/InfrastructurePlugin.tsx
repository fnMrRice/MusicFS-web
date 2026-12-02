import type { ManagedPlugin, PluginStorage } from "../api/directories";
import { tr } from "../i18n";

const storageStates: Record<Extract<PluginStorage, { selected: true }>["runtimeState"], string> = {
  ready: "可用",
  unavailable: "不可用",
  unknown: "未知",
};

export function InfrastructurePluginBadges({ plugin }: { plugin: ManagedPlugin }) {
  const execution = plugin.runtime?.execution ?? plugin.plugin.execution;
  return <span className="plugin-infrastructure-badges">
    {plugin.required && <span className="badge">{tr("必需")}</span>}
    <span className="badge">{tr(execution === "sandbox" ? "沙箱执行" : "原生执行")}</span>
  </span>;
}

export function InfrastructurePluginDetails({ plugin }: { plugin: ManagedPlugin }) {
  const reader = plugin.plugin.type.includes("resource-acquisition");
  const local = plugin.plugin.id === "musicfs.resource.local";
  return <div className="plugin-infrastructure">
    {plugin.builtin && <>
      <dl className="plugin-properties">
        <div><dt>{tr("运行方式")}</dt><dd>{tr("服务端内置")}</dd></div>
        {reader && <>
          <div><dt>{tr("支持的协议")}</dt><dd>{plugin.builtin.capabilities?.join(" · ")}</dd></div>
          <div><dt>{tr("资源位置")}</dt><dd>{plugin.builtin.locationIds?.length
            ? plugin.builtin.locationIds.map(id => <div key={id}><code>{local ? "local" : "resource"}://{id}</code></div>)
            : tr("尚未配置资源位置")}</dd></div>
        </>}
        {!reader && <div><dt>{tr("业务配置")}</dt><dd>{tr(plugin.builtin.configured ? "已配置" : "未配置")}</dd></div>}
      </dl>
      {reader && <p className="muted">{tr(local
        ? "请在本地文件读取插件的配置中添加可读目录。" : "在对应读取插件 YAML 的 locations 中配置此插件可读取的位置。")}</p>}
    </>}
    {plugin.storage && <>
      <p>{tr("数据库为服务端必需组件，不能停用。后端由服务端启动配置选择，修改后需重启服务端。")}</p>
      <dl className="plugin-properties">
        <div><dt>{tr("数据库后端")}</dt><dd>{plugin.storage.backend}</dd></div>
        {plugin.storage.selected && <div><dt>{tr("健康状态")}</dt><dd>{tr(storageStates[plugin.storage.runtimeState])}</dd></div>}
      </dl>
    </>}
  </div>;
}
