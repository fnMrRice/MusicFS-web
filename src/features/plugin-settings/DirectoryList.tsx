import type { DirectoryEntry } from "../../api/types";
import { tr } from "../../i18n";

export function DirectoryList({ label, description, entries, disabled, readOnly, change }: {
  label: string; description: string; entries: DirectoryEntry[]; disabled: boolean; readOnly?: boolean;
  change: (entries: DirectoryEntry[]) => void;
}) {
  function edit(index: number, key: keyof DirectoryEntry, text: string) {
    change(entries.map((entry, i) => i === index ? { ...entry, [key]: text } : entry));
  }
  return <fieldset className="plugin-setting-field plugin-directory-list" aria-label={label} disabled={disabled}>
    <legend><span className="plugin-directory-heading">{label}
      {!readOnly && <button type="button" disabled={disabled} onClick={() => change([...entries, { id: "", path: "" }])}>{tr("添加目录")}</button>}
    </span></legend>
    {description && <p className="muted">{description}</p>}
    {!entries.length && <p className="muted">{tr("暂无已添加目录")}</p>}
    {entries.map((entry, index) => <div key={index} className="plugin-directory-row">
      {!readOnly && <button type="button" onClick={() => change(entries.filter((_, i) => i !== index))}
        aria-label={entry.id ? tr("移除目录 {0}", { 0: entry.id }) : tr("移除目录")}>{tr("移除目录")}</button>}
      <label>{tr("目录标识")}<input type="text" required readOnly={readOnly} value={entry.id}
        onChange={event => edit(index, "id", event.target.value)} /></label>
      <label>{tr("服务器目录路径")}<input type="text" required readOnly={readOnly} value={entry.path}
        onChange={event => edit(index, "path", event.target.value)} /></label>
    </div>)}
  </fieldset>;
}
