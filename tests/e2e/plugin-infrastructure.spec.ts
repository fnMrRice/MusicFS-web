import { expect, test, type Locator, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import type { ManagedPlugin } from "../../src/api/directories";
import { localPlugin } from "../fixtures/plugins";

test.use({ locale: "zh-CN" });

let server: PreviewServer;
const origin = "http://127.0.0.1:18150";
const database: ManagedPlugin = {
  pluginId: "musicfs.plugin.storage.sqlite",
  plugin: { id: "musicfs.plugin.storage.sqlite", name: { common: "SQLite" }, description: { common: "SQLite" }, type: ["provider"], execution: "native" as const, permission: { provides: [], requires: [] }, features: ["database"] },
  version: "1.0.0", supportsMultipleInstances: false, instances: [], required: true, stateMutable: false, configuredEnabled: true,
  storage: { backend: "sqlite", mode: "builtin", selected: true, runtimeState: "ready" },
};
const legacy = { pluginId: localPlugin.id, plugin: localPlugin, version: "1.0.0", supportsMultipleInstances: false, instances: [] };

test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 18150, strictPort: true } });
});
test.afterAll(async () => { await new Promise<void>(resolve => server?.httpServer.close(() => resolve())); });

async function openPlugins(page: Page, items: unknown[]) {
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = { items: [], nextCursor: null };
    if (path.endsWith("/health/ready")) json = { product: "MusicFS", apiVersion: "1", ready: true, instanceId: "infrastructure-test" };
    if (path.endsWith("/auth/status")) json = { authenticated: true };
    if (path.endsWith("/admin/plugins")) json = { items, writable: true, revision: "rev-1" };
    return route.fulfill({ json });
  });
  await page.goto(`${origin}/#/settings?tab=plugins`);
  return page.locator(".settings-card.plugin-status");
}

function entry(card: Locator, id: string) {
  return card.locator(".plugin-entry").filter({ has: card.page().getByText(id, { exact: true }) });
}

test("execution mode is displayed from the server declaration", async ({ page }) => {
  const items = [{ ...legacy, execution: "sandbox" }, { ...database, execution: "native" }];
  const card = await openPlugins(page, items);
  for (const [id, label] of [[localPlugin.id, "沙箱执行"], [database.pluginId, "原生执行"]]) {
    const plugin = entry(card, id);
    await expect(plugin.locator(".plugin-infrastructure-badges")).toContainText(label);
    await plugin.locator(".plugin-entry-toggle").click();
    await expect(plugin.getByRole("combobox", { name: /执行|运行方式/ })).toHaveCount(0);
    await expect(plugin.getByRole("radio", { name: /沙箱|原生/ })).toHaveCount(0);
  }
});

test("builtin algorithms show configuration and purpose without fake instances", async ({ page }) => {
  const items: ManagedPlugin[] = [
    ["analysis.chromaprint", "音频分析", "audio-analysis", "audio-analysis", false],
    ["tags.flac", "FLAC 标签", "metadata", "tag-format", false],
    ["matching.standard", "标准录音匹配", "audio-analysis", "matching.candidates", true],
    ["transform.thumbnail", "封面缩略图", "metadata", "content-transform", true],
  ].map(([suffix, label, purpose, capability, configured]) => {
    const id = `musicfs.plugin.${suffix}`;
    return { pluginId: id, plugin: { id, name: { common: String(label) }, description: { common: String(label) }, type: ["provider"], execution: "native" as const, permission: { provides: [], requires: [] }, features: [String(purpose)] }, version: "0.1.0", supportsMultipleInstances: false,
      instances: [], stateMutable: false, execution: "native", builtin: { configured: Boolean(configured), capabilities: [String(capability)] } };
  });
  const card = await openPlugins(page, items);
  for (const plugin of items) {
    const item = entry(card, plugin.pluginId);
    await item.locator(".plugin-entry-toggle").click();
    await expect(item.getByText("服务端内置", { exact: true })).toBeVisible();
    await expect(item).not.toContainText("内置能力已装配到服务端主进程");
    await expect(item.locator(".plugin-properties")).toContainText(plugin.builtin?.configured ? "已配置" : "未配置");
    await expect(item.getByText("暂无插件实例。", { exact: true })).toHaveCount(0);
    await expect(item.getByRole("button")).toHaveCount(1);
  }
  const types = card.getByRole("group", { name: "插件类型", exact: true });
  const audioAnalysis = types.getByRole("checkbox", { name: "音频分析", exact: true });
  await expect(types.getByRole("checkbox", { name: "录音匹配", exact: true })).toHaveCount(0);
  await audioAnalysis.check();
  await expect(card.locator(".plugin-entry")).toHaveCount(2);
  await expect(entry(card, "musicfs.plugin.analysis.chromaprint")).toBeVisible();
  await expect(entry(card, "musicfs.plugin.matching.standard").locator(".plugin-entry-toggle")).toContainText("标准录音匹配");
  await audioAnalysis.uncheck();
  await types.getByRole("checkbox", { name: "元数据", exact: true }).check();
  await expect(card.locator(".plugin-entry")).toHaveCount(2);
  await expect(entry(card, "musicfs.plugin.tags.flac")).toBeVisible();
  await expect(entry(card, "musicfs.plugin.transform.thumbnail")).toBeVisible();
});

test("database is required and read-only", async ({ page }, info) => {
  const unused: ManagedPlugin = {
    ...database, pluginId: "musicfs.plugin.storage.postgres",
    plugin: { ...database.plugin, id: "musicfs.plugin.storage.postgres", name: { common: "PostgreSQL" } },
    storage: { backend: "postgres", mode: "builtin", selected: false, runtimeState: "idle" }, settingsAvailable: true,
  };
  const card = await openPlugins(page, [database, unused, legacy]);
  const db = entry(card, database.pluginId);
  await expect(db.getByText("当前使用", { exact: true })).toBeVisible();
  await db.locator(".plugin-entry-toggle").click();
  await expect(db.locator(".plugin-infrastructure-badges")).toContainText("必需");
  await expect(db).toContainText("数据库为服务端必需组件，不能停用");
  await expect(db).toContainText("修改后需重启服务端");
  await expect(db.locator(".plugin-properties")).toContainText("sqlite");
  await expect(db.locator(".plugin-properties")).toContainText("服务端内置");
  await expect(db.locator(".plugin-properties")).toContainText("可用");
  await expect(db.getByText("暂无插件实例。", { exact: true })).toHaveCount(0);
  await expect(db.getByRole("button")).toHaveCount(1);
  await expect(db.getByRole("switch")).toHaveCount(0);
  await expect(db.getByRole("checkbox")).toHaveCount(0);
  const other = entry(card, unused.pluginId);
  await expect(other.getByText("已启用，未选用", { exact: true })).toBeVisible();
  await expect(db.getByText("数据库配置无效，请检查插件配置文件", { exact: true })).toHaveCount(0);
  await other.locator(".plugin-entry-toggle").click();
  await expect(other.locator(".plugin-properties")).toContainText("postgres");
  await expect(other.getByRole("button", { name: "配置 PostgreSQL" })).toBeVisible();
  await expect(other.getByRole("button", { name: "禁用插件" })).toHaveCount(0);
  await expect(other.getByText("健康状态")).toHaveCount(0);
  const old = entry(card, legacy.pluginId);
  await old.locator(".plugin-entry-toggle").click();
  await expect(old.getByText("暂无插件实例。", { exact: true })).toBeVisible();
  await expect(old.locator(".plugin-infrastructure")).toHaveCount(0);
  await old.locator(".plugin-entry-toggle").click();
  await page.setViewportSize({ width: 1200, height: 1400 });
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("infrastructure-desktop.png"), fullPage: true });
});

test("invalid database files show a correction hint while settings are unavailable", async ({ page }) => {
  const invalid: ManagedPlugin = {
    ...database, settingsAvailable: false,
    storage: { backend: "sqlite", mode: "builtin", selected: false, runtimeState: "idle", configurationError: "INVALID_CONFIGURATION" },
  };
  const card = await openPlugins(page, [invalid]);
  const db = entry(card, invalid.pluginId);
  await expect(db.getByText("数据库配置无效，请检查插件配置文件", { exact: true })).toBeVisible();
  await expect(db.getByRole("button", { name: "配置 SQLite" })).toHaveCount(0);
});

test("external database identity and health come from its payload", async ({ page }) => {
  const plugin = { id: "example.database.custom", name: { common: "Custom Database", "zh-CN": "自定义数据库" }, description: { common: "Custom Database" }, type: ["provider"], execution: "native" as const, permission: { provides: [], requires: [] }, features: ["database"] };
  const card = await openPlugins(page, [{ ...database, pluginId: plugin.id, plugin, version: "4.3.2",
    storage: { backend: "plugin", mode: "process", selected: true, runtimeState: "unavailable" } }]);
  const db = entry(card, plugin.id);
  await expect(db.locator(".plugin-entry-toggle")).toContainText("自定义数据库");
  await expect(db.locator(".plugin-entry-heading").getByText("4.3.2", { exact: false })).toBeVisible();
  await db.locator(".plugin-entry-toggle").click();
  await expect(db.locator(".plugin-properties")).toContainText("plugin");
  await expect(db.locator(".plugin-properties")).toContainText("独立进程");
  await expect(db.locator(".plugin-properties")).toContainText("不可用");
  await expect(db.getByRole("button")).toHaveCount(1);
});

test("infrastructure labels and guidance follow the English language preference", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("musicfs:language", "en"));
  const card = await openPlugins(page, [{ ...database, storage: { ...database.storage, runtimeState: "unknown" } }]);
  const db = entry(card, database.pluginId);
  await db.locator(".plugin-entry-toggle").click();
  await expect(db.locator(".plugin-infrastructure-badges")).toContainText("Required");
  await expect(db.locator(".plugin-purposes")).toContainText("Database");
  await expect(db).toContainText("cannot be disabled");
  await expect(db.locator(".plugin-properties")).toContainText("Unknown");
  await expect(db.locator(".plugin-properties")).toContainText("Built into server");
  await expect(card.getByRole("group", { name: "Plugin types", exact: true }).getByRole("checkbox", { name: "Database", exact: true })).toBeVisible();
});
