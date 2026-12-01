import { expect, test } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { localPlugin } from "../fixtures/plugins";

let server: PreviewServer;
const origin = "http://127.0.0.1:18156";
test.use({ locale: "zh-CN" });
test.beforeAll(async () => { server = await preview({ preview: { host: "127.0.0.1", port: 18156, strictPort: true } }); });
test.afterAll(async () => { await new Promise<void>(resolve => server?.httpServer.close(() => resolve())); });

test("configuration dialog renders granted values and saves only editable preferences", async ({ page }) => {
  const id = localPlugin.id;
  const option = { id: "views", name: { common: "Views", zh_CN: "视图" }, description: { common: "Views to display" },
    type: "multiselection", selections: ["albums", "tracks"], default: [] };
  const fixed = { id: "region", name: { common: "Region" }, description: { common: "Region from file" }, type: "text", default: "" };
  const metadata = { ...localPlugin, preference: [option], configuration: [fixed] };
  const current = { execution: "sandbox", permission: {}, preference: { views: ["albums"] }, configuration: { region: "hk" } };
  const item = { pluginId: id, plugin: metadata, runtime: current, settingsAvailable: true, instances: [], version: "1.0.0" };
  const settings = { pluginId: id, revision: 3, values: { views: ["albums"], region: "hk" },
    schema: { revision: "schema", title: "Local Music", actions: [], fields: [
      { key: "views", type: "multiselect", defaultValue: [], label: "视图", options: option.selections.map(value => ({ value, label: value })) },
      { key: "region", type: "text", label: "Region", readOnly: true, defaultValue: "" },
    ] } };
  let submitted: unknown;
  await page.route("**/api/v1/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = { items: [], nextCursor: null };
    if (path.endsWith("/health/ready")) json = { product: "MusicFS", apiVersion: "1", ready: true, instanceId: "preferences-test" };
    if (path.endsWith("/auth/status")) json = { authenticated: true };
    if (path.endsWith("/admin/plugins")) json = { items: [item] };
    if (path.endsWith("/plugin-settings/" + id)) {
      json = settings;
      if (route.request().method() === "PUT") {
        submitted = route.request().postDataJSON();
        json = { ...settings, revision: 4, values: { ...settings.values, views: ["albums", "tracks"] } };
      }
    }
    await route.fulfill({ json });
  });
  await page.goto(origin + "/#/settings?tab=plugins");
  await page.getByRole("button", { name: "配置 本地音乐" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { name: "albums" })).toBeChecked();
  await expect(dialog.getByText("hk", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Region" })).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "tracks" }).check();
  await dialog.getByRole("button", { name: "保存设置" }).click();
  await expect(dialog.getByRole("status")).toContainText("设置已保存");
  expect(submitted).toEqual({ expectedRevision: 3, schemaRevision: "schema", values: { views: ["albums", "tracks"] } });
});

test("shows missing permissions and the dependent plugins saved for next startup", async ({ page }) => {
  const id = localPlugin.id;
  const permission = { provides: [{ name: "resource", children: [{ name: "read", description: { common: "Read", zh_CN: "读取文件" } }] }], requires: ["catalog.read"] };
  const item = { pluginId: id, plugin: { ...localPlugin, permission }, version: "1.0.0", instances: [], configuredEnabled: true, stateMutable: true,
    missingPermissions: [{ permission: "catalog.read", providers: ["example.catalog"] }] };
  let saved: unknown;
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = { items: [], nextCursor: null };
    if (path.endsWith("/health/ready")) json = { product: "MusicFS", apiVersion: "1", ready: true, instanceId: "permission-test" };
    if (path.endsWith("/auth/status")) json = { authenticated: true };
    if (path.endsWith("/admin/plugins")) json = { revision: "rev", writable: true, items: [item] };
    if (path.endsWith("/state")) { saved = route.request().postDataJSON(); json = { status: "succeeded", restartRequired: true, affectedPlugins: ["example.consumer"] }; }
    return route.fulfill({ json });
  });
  await page.goto(origin + "/#/settings?tab=plugins");
  const plugin = page.locator(".plugin-entry").filter({ hasText: id });
  await expect(plugin.locator(".plugin-entry-toggle")).toContainText("权限缺失");
  await plugin.locator(".plugin-entry-toggle").click();
  await plugin.getByText("权限缺失", { exact: true }).last().click();
  await expect(plugin.locator(".plugin-permission-details").getByText("catalog.read", { exact: true })).toBeVisible();
  await plugin.getByText("提供的权限").click();
  await expect(plugin.getByText("读取文件", { exact: false })).toBeVisible();
  await plugin.getByRole("button", { name: "禁用插件" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "禁用插件" }).click();
  await expect(dialog).toContainText("重启服务端后生效");
  await expect(dialog).toContainText("example.consumer");
  expect(saved).toMatchObject({ enabled: false });
});
