import { expect, test } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import type { DirectoryEntry, PluginIdentity } from "../../src/api/types";

let server: PreviewServer;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => { await new Promise<void>(resolve => server?.httpServer.close(() => resolve())); });

test("directory preferences show the saved roots and support adding, removing and cancelling", async ({ page }) => {
  const id = "musicfs.resource.local";
  const preference = [["readRoots", "可读目录"], ["writeRoots", "可写目录"]].map(([id, label]) => ({
    id, name: { common: label }, description: { common: "" }, type: "directoryList" as const, default: [],
  }));
  const plugin: PluginIdentity = { id, name: { common: "本地文件" }, description: { common: "" }, type: ["resource-acquisition"],
    execution: "native", features: [], permission: { provides: [], requires: [] }, preference };
  let values: Record<string, DirectoryEntry[]> = { readRoots: [{ id: "music", path: "/mnt/music" }],
    writeRoots: [{ id: "drafts", path: "/mnt/drafts" }] };
  let revision = 1;
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = { items: [], nextCursor: null };
    if (path.endsWith("/health/ready")) json = { product: "MusicFS", apiVersion: "1", ready: true, instanceId: "directory-settings" };
    if (path.endsWith("/auth/status")) json = { authenticated: true };
    if (path.endsWith("/admin/plugins")) json = { writable: true, revision: "1", items: [{ plugin, instances: [],
      version: "1.0.0", supportsMultipleInstances: false, settingsAvailable: true,
      runtime: { execution: "native", permission: {}, preference: values, configuration: {} } }] };
    if (path.endsWith("/plugin-settings/" + id)) {
      if (route.request().method() === "PUT") {
        const request = route.request().postDataJSON();
        expect(request.expectedRevision).toBe(revision);
        values = request.values;
        revision++;
      }
      json = { pluginId: id, values, revision, schema: { title: "本地文件", revision: "1", actions: [],
        fields: preference.map(f => ({ key: f.id, label: f.name.common, type: f.type, defaultValue: f.default })) } };
    }
    return route.fulfill({ json });
  });
  await page.goto(server.resolvedUrls!.local[0] + "#/settings?tab=plugins");
  const open = page.getByRole("button", { name: "配置 本地文件", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog");
  const read = dialog.getByRole("group", { name: "可读目录" });
  const write = dialog.getByRole("group", { name: "可写目录" });
  const save = dialog.getByRole("button", { name: "保存设置" });
  await expect(read.getByLabel("服务器目录路径")).toHaveValue("/mnt/music");
  await expect(write.getByLabel("目录标识")).toHaveValue("drafts");
  for (const group of [read, write]) {
    const positions = await group.evaluate(field => {
      const title = document.createRange();
      title.selectNodeContents(field.querySelector("legend span")!.firstChild!);
      const heading = title.getBoundingClientRect();
      const add = field.querySelector("legend button")!.getBoundingClientRect();
      const remove = field.querySelector(".plugin-directory-row button")!.getBoundingClientRect();
      const input = field.querySelector("input")!.getBoundingClientRect();
      return { heading: heading.right <= add.left && heading.top < add.bottom && add.top < heading.bottom,
        row: remove.right <= input.left };
    });
    expect(positions).toEqual({ heading: true, row: true });
  }
  await write.getByRole("button", { name: "移除目录 drafts" }).click();
  await read.getByRole("button", { name: "添加目录" }).click();
  await expect(save).toBeDisabled();
  await read.getByLabel("目录标识").nth(1).fill("songs");
  await read.getByLabel("服务器目录路径").nth(1).fill("/music/songs");
  await save.click();
  await expect(dialog.getByRole("status")).toHaveText("设置已保存。");
  expect(values).toEqual({ readRoots: [{ id: "music", path: "/mnt/music" }, { id: "songs", path: "/music/songs" }], writeRoots: [] });
  await read.getByRole("button", { name: "移除目录 songs" }).click();
  await dialog.getByRole("button", { name: "取消" }).click();
  await open.click();
  await expect(read.getByLabel("服务器目录路径").nth(1)).toHaveValue("/music/songs");
  await expect(write.getByText("暂无已添加目录")).toBeVisible();
  expect(revision).toBe(2);
});
