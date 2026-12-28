import { expect, type Locator, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { PluginSettings } from "../../src/api/plugin-settings";
import type { CDDirectoryInfo, WorkPackage } from "../../src/api/work-packages";
import type { Work } from "../../src/api/works";
import type { DirectoryTestServer } from "./directory-server";

export async function inspectRippedAlbum(page: Page, server: DirectoryTestServer, title: string) {
  await page.goto(`${server.origin}/#/works?contentType=cd_album`);
  await page.getByRole("button", { name: "创建专辑", exact: true }).click();
  const create = page.getByRole("dialog", { name: "新建专辑", exact: true });
  await create.getByRole("button", { name: "设置抓轨目录", exact: true }).click();
  const directories = page.getByRole("dialog", { name: "添加本地目录", exact: true });
  await expect(directories.getByText("请在本地文件读取插件的配置中添加可读目录。")).toBeVisible();
  await directories.getByRole("button", { name: "关闭", exact: true }).click();
  const settingsURL = `${server.origin}/api/v1/plugin-settings/musicfs.resource.local`;
  const settings = await (await page.request.get(settingsURL)).json() as PluginSettings;
  const saved = await page.request.put(settingsURL, { headers: { Origin: server.origin }, data: {
    expectedRevision: settings.revision, schemaRevision: settings.schema.revision,
    values: { readRoots: [{ id: "rips", path: server.secondAllowedRoot }, { id: "collection", path: server.allowedRoot }], writeRoots: [] },
  } });
  expect(saved.ok(), await saved.text()).toBe(true);
  await create.getByRole("button", { name: "设置抓轨目录", exact: true }).click();
  const tree = directories.getByRole("tree", { name: "本地文件读取插件的可读目录" });
  await expect(tree.getByText("resource://rips", { exact: true })).toBeVisible();
  await expect(tree.getByText("resource://collection", { exact: true })).toBeVisible();
  await expect(tree.getByRole("treeitem")).toHaveCount(2);
  await tree.getByRole("button", { name: "展开目录 rips", exact: true }).click();
  await directories.getByRole("checkbox", { name: `选择目录 ${basename(server.secondSelectedRoot)}`, exact: true }).check();
  await directories.getByRole("button", { name: "添加所选目录", exact: true }).click();
  await expect(directories).toHaveCount(0);
  await create.getByRole("button", { name: "选择目录", exact: true }).click();
  await create.getByRole("button", { name: `进入目录 ${title}`, exact: true }).click();
  await create.getByRole("button", { name: "选择当前目录", exact: true }).click();
  const [inspect] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/cd-album-draft/inspect")),
    create.getByRole("button", { name: "自动配置", exact: true }).click(),
  ]);
  expect(inspect.status(), await inspect.text()).toBe(200);
  await expect(create.getByLabel("专辑名", { exact: true })).toHaveValue(title);
  await expect(create.getByRole("textbox", { name: "专辑内容", exact: true })).toHaveValue("");
  await expect(create.getByLabel("署名名称 1", { exact: true })).toHaveValue("室内乐团");
  await expect(create.getByRole("img", { name: "专辑封面" })).toHaveJSProperty("naturalWidth", 2);
  return { create, draft: await inspect.json() as CDDirectoryInfo };
}

export async function importRippedAlbum(page: Page, create: Locator, title: string) {
  const [created, imported] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/works") && response.request().method() === "POST"),
    page.waitForResponse(response => /\/works\/[^/]+\/packages$/.test(response.url()) && response.request().method() === "POST"),
    create.getByRole("button", { name: "创建专辑", exact: true }).click(),
  ]);
  expect(created.status(), await created.text()).toBe(201);
  expect(imported.status(), await imported.text()).toBe(200);
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  const work = await created.json() as Work;
  expect(work.discs).toEqual(created.request().postDataJSON().discs);
  return { work, imported: await imported.json() as WorkPackage };
}

export async function writeCover(page: Page, directory: string, width: number) {
  const png = await page.evaluate(size => {
    const canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = 2;
    return canvas.toDataURL("image/png").split(",")[1];
  }, width);
  writeFileSync(join(directory, "cover.png"), Buffer.from(png, "base64"));
}
