import { expect, test, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import type { Scraper } from "../../src/api/scrapers";
import type { ContentType, Work, WorkInput } from "../../src/api/works";
import { instanceIds } from "../fixtures/plugins";

const port = 18198;
const origin = `http://127.0.0.1:${port}`;
let server: PreviewServer;
test.beforeAll(async () => { server = await preview({ preview: { host: "127.0.0.1", port, strictPort: true } }); });
test.afterAll(async () => { await new Promise<void>(resolve => server?.httpServer.close(() => resolve())); });

const type: ContentType = {
  id: "cd_album", pluginId: "musicfs.plugin.content.cd_album", pluginVersion: "1.0.0", name: "CD专辑", description: "",
  library: { order: 10, icon: "disc", trackListOptional: true }, views: ["work-list", "work-detail"],
  creditRoles: [{ id: "artist", name: "艺术家" }], externalIdNamespaces: [],
};
const release = {
  id: "release-26", title: "远山录音室发行", album: "远山夜曲（录音室版）", artist: "秋草乐团", description: "现场乐队录音。",
  imageUrl: "https://coverartarchive.org/release/26/front", candidateToken: "edition-26",
  tracks: [{ disc: 1, number: 1, title: "山风" }, { disc: 1, number: 2, title: "溪流" }],
};

const catalog: Scraper = { pluginId: "example.release-catalog", name: "发行目录", type: "scraper", fields: ["albumDetails"], available: true };

async function mockEditor(page: Page, scrapers: Scraper[], pluginId = type.pluginId) {
  const submissions: WorkInput[] = [];
  let created: Work | undefined;
  await page.routeWebSocket("**/api/v1/control", () => {});
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (path === "/health/ready") return route.fulfill({ json: { product: "MusicFS", ready: true, apiVersion: "1", instanceId: "cd-edit" } });
    if (path === "/auth/status") return route.fulfill({ json: { authenticated: true } });
    if (path === "/content-types") return route.fulfill({ json: { items: [{ ...type, pluginId }] } });
    if (path === "/scrapers") return route.fulfill({ json: { items: scrapers } });
    if (path === "/works" && request.method() === "POST") {
      const input: WorkInput = request.postDataJSON();
      submissions.push(input);
      created = { ...input, coverPath: input.coverImage ? "/api/v1/works/album/cover" : input.coverUrl,
        workId: "album", revision: 1, createdAt: "2026-10-22T01:00:00Z", updatedAt: "2026-10-22T01:00:00Z" };
      return route.fulfill({ status: 201, json: created });
    }
    if (path === "/works/album" && created) return route.fulfill({ json: created });
    return route.fulfill({ json: { items: [], nextAfter: null, nextCursor: null, libraryRevision: "1" } });
  });
  return submissions;
}

const ripPlugin = { id: type.pluginId, type: ["music-source", "content-type"], features: ["directory-source"] };

for (const missingReader of [true, false]) {
  test(`a CD draft explains ${missingReader ? "missing file reader permissions" : "a disabled rip instance"}`, async ({ page }) => {
    await mockEditor(page, []);
    await page.route("**/api/v1/admin/plugins", route => route.fulfill({ json: { items: [{
      plugin: ripPlugin, instances: [{ instanceId: instanceIds.cdrip, runtimeState: "disabled", reason: null }],
      missingPermissions: missingReader ? [{ permission: "resource.file.read", providers: [] }] : [],
    }] } }));
    await page.goto(`${origin}/#/works?contentType=cd_album`);
    await page.getByRole("button", { name: "创建专辑", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "新建专辑", exact: true });
    await expect(editor.getByText(missingReader
      ? "权限缺失 · resource.file.read · 请检查本地文件读取插件的启用状态。" : "CD 抓轨实例已停用。")).toBeVisible();
    await expect(editor.getByRole("button", { name: "设置抓轨目录" })).toHaveCount(0);
  });
}

test("a CD draft configures only a selected instance of the declared owner without scanning", async ({ page }) => {
  const owner = "example.rip";
  await mockEditor(page, [], owner);
  await page.route("**/api/v1/admin/plugins", route => route.fulfill({ json: { items: [
    { plugin: ripPlugin, instances: [{ instanceId: instanceIds.cdrip, name: "另一插件", runtimeState: "ready" }] },
    { plugin: { ...ripPlugin, id: owner }, instances: [
      { instanceId: instanceIds.custom, name: "位置一", runtimeState: "ready" },
      { instanceId: instanceIds.customFolder, name: "位置二", runtimeState: "pending_configuration" },
      { instanceId: instanceIds.unknown, name: "已停用", runtimeState: "disabled" },
    ] },
  ] } }));
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() === "PUT" || request.url().endsWith("/scan-jobs")) writes.push(new URL(request.url()).pathname);
  });
  const path = "local://rips";
  const selected = `/api/v1/admin/plugin-instances/${instanceIds.customFolder}`;
  await page.route(`**${selected}/configuration`, route => {
    if (route.request().method() === "PUT") {
      expect(route.request().postDataJSON().musicRoots).toMatchObject([{ path }]);
      return route.fulfill({ status: 202, json: { operationId: "save", status: "succeeded", errorCode: null } });
    }
    return route.fulfill({ json: { revision: "r1", roots: [] } });
  });
  await page.route(`**${selected}/directories*`, route => route.fulfill({ json: {
    revision: "r1", path: null, parentPath: null, configuredRootId: null, nextCursor: null,
    items: [{ path, name: "抓轨", available: true, configuredRootId: null }],
  } }));
  await page.goto(`${origin}/#/works?contentType=cd_album`);
  await page.getByRole("button", { name: "创建专辑", exact: true }).click();
  const settings = page.getByRole("button", { name: /^设置抓轨目录/ });
  await expect(settings).toHaveText(["设置抓轨目录：位置一", "设置抓轨目录：位置二"]);
  await expect(page.getByRole("button", { name: "选择目录", exact: true })).toBeDisabled();
  await settings.nth(1).click();
  const dialog = page.getByRole("dialog", { name: "添加本地目录", exact: true });
  await expect(dialog.getByRole("heading", { name: "本地文件读取插件的可读目录" })).toBeVisible();
  await expect(dialog.getByText(/保存后将自动扫描音乐/)).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "选择目录 抓轨" }).check();
  await dialog.getByRole("button", { name: "添加所选目录" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(settings).toHaveCount(2);
  expect(writes).toEqual([`${selected}/configuration`]);
});

for (const failed of [false, true]) {
  test(`a CD draft browses only authorized roots when plugin metadata ${failed ? "fails" : "lacks directory support"}`, async ({ page }) => {
    await mockEditor(page, []);
    await page.route("**/api/v1/admin/plugins", route => failed
      ? route.fulfill({ status: 503, json: { code: "TEMPORARY_FAILURE" } })
      : route.fulfill({ json: { items: [{ plugin: { ...ripPlugin, features: [] }, instances: [{ instanceId: instanceIds.cdrip, runtimeState: "ready" }] }] } }));
    await page.route("**/api/v1/cd-album-draft/package-sources", route => route.fulfill({ json: { items: [
      { providerInstanceId: instanceIds.customFolder, name: "授权来源", roots: [{ id: "rip", name: "抓轨目录" }] },
    ] } }));
    await page.route("**/api/v1/cd-album-draft/package-directories?*", route => {
      expect(Object.fromEntries(new URL(route.request().url()).searchParams)).toEqual({
        providerInstanceId: instanceIds.customFolder, rootId: "rip", path: ".",
      });
      return route.fulfill({ json: { path: ".", directories: [] } });
    });
    await page.goto(`${origin}/#/works?contentType=cd_album`);
    await page.getByRole("button", { name: "创建专辑", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "新建专辑", exact: true });
    await editor.getByRole("button", { name: "选择目录", exact: true }).click();
    await editor.getByRole("button", { name: "选择当前目录" }).click();
    await expect(editor.getByText("授权来源 / 抓轨目录")).toBeVisible();
    await expect(editor.getByRole("button", { name: "自动配置" })).toBeEnabled();
    await expect(editor.getByRole("button", { name: /^设置抓轨目录/ })).toHaveCount(0);
  });
}

for (const localCover of [true, false]) {
  test(`a CD album draft searches by name and saves the ${localCover ? "selected local" : "release"} cover`, async ({ page }) => {
    const submissions = await mockEditor(page, [catalog]);
    await page.route(release.imageUrl, route => route.fulfill({ contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="blue"/></svg>' }));
    await page.route(`**/api/v1/scrapers/${catalog.pluginId}/search`, route => {
      expect(route.request().postDataJSON()).toEqual({ field: "albumDetails", query: { title: "远山" } });
      return route.fulfill({ json: { items: [release] } });
    });
    await page.goto(`${origin}/#/works?contentType=cd_album`);
    await page.getByRole("button", { name: "创建专辑", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "新建专辑", exact: true });
    await editor.getByLabel("专辑名", { exact: true }).fill("远山");
    await editor.getByRole("button", { name: "搜索专辑信息" }).click();
    const search = page.getByRole("dialog", { name: "搜索专辑信息", exact: true });
    await expect(search.getByLabel("标题或关键词")).toHaveValue("远山");
    await search.getByRole("button", { name: "搜索", exact: true }).click();
    await search.getByRole("button", { name: "填入专辑" }).click();
    await expect(search).toHaveCount(0);
    await expect(editor.getByLabel("专辑名", { exact: true })).toHaveValue(release.album);
    const content = editor.getByLabel("专辑内容");
    await expect(content).toHaveValue(release.description);
    const titles = editor.getByLabel("曲名", { exact: true });
    await expect(titles.nth(0)).toHaveValue("山风");
    await expect(titles.nth(1)).toHaveValue("溪流");
    const editedDescription = `${release.description}\n附带歌词册。`;
    await content.fill(editedDescription);
    await expect(editor.getByLabel("署名名称 1")).toHaveValue(release.artist);
    const cover = editor.getByRole("img", { name: "专辑封面" });
    await expect(cover).toHaveAttribute("src", release.imageUrl);
    if (localCover) {
      const png = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 4; canvas.height = 3;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#986543"; context.fillRect(0, 0, 4, 3);
        return canvas.toDataURL("image/png").split(",")[1];
      });
      await editor.getByLabel("专辑封面", { exact: true }).setInputFiles({ name: "my-cover.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await expect(cover).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
      await expect(cover).toHaveJSProperty("naturalWidth", 4);
    }
    const chosenCover = await cover.getAttribute("src");
    await editor.getByRole("button", { name: "创建专辑", exact: true }).click();
    await expect(page.getByRole("heading", { name: release.album, exact: true })).toBeVisible();
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({ contentType: type.id, title: release.album, description: editedDescription,
      credits: [{ role: "artist", name: release.artist }], [localCover ? "coverImage" : "coverUrl"]: chosenCover,
      discs: [{ number: 1, tracks: [{ number: 1, title: "山风", composer: "" }, { number: 2, title: "溪流", composer: "" }] }] });
    expect(submissions[0]).not.toHaveProperty(localCover ? "coverUrl" : "coverImage");
  });
}

test("a CD album draft reads the chosen GD3 edition and keeps the entered TOC and track list", async ({ page }) => {
  const gd3: Scraper = { pluginId: "musicfs.scraper.gd3", name: "GD3", type: "scraper", fields: ["albumDetails"],
    available: true, externalIdNamespace: "gd3", requiresDiscToc: true };
  const submissions = await mockEditor(page, [catalog, gd3]);
  const toc = "0:12345:28764";
  const candidates = [
    { id: "51", title: "远山初版", candidateToken: "first-edition" },
    { id: "82", title: "远山纪念版", candidateToken: "second-edition" },
  ];
  const edition = { ...candidates[1], artist: "秋草乐团", candidateToken: "full-edition",
    tracks: [{ disc: 1, number: 1, title: "晚风序曲" }, { disc: 1, number: 2, title: "晨间小调" }] };
  const searches: unknown[] = [];
  await page.route(`**/api/v1/scrapers/${gd3.pluginId}/search`, route => {
    const body = route.request().postDataJSON();
    searches.push(body);
    return route.fulfill({ json: { items: body.query.externalId === edition.id ? [edition] : candidates } });
  });
  await page.goto(`${origin}/#/works?contentType=cd_album`);
  await page.getByRole("button", { name: "创建专辑", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "新建专辑" });
  await editor.getByRole("button", { name: "搜索专辑信息" }).click();
  const search = page.getByRole("dialog", { name: "搜索专辑信息" });
  await search.getByLabel("资料来源").selectOption(gd3.pluginId);
  const lookup = search.getByRole("button", { name: "搜索", exact: true });
  await expect(lookup).toBeDisabled();
  await search.getByLabel(/光盘目录（TOC）/).fill(toc);
  await lookup.click();
  const selected = search.locator("details").filter({ hasText: edition.title });
  await selected.locator("summary").click();
  await selected.getByRole("button", { name: "读取此发行的完整资料" }).click();
  await expect(search.getByText(edition.tracks[1].title, { exact: true })).toBeVisible();
  expect(searches).toEqual([
    { field: "albumDetails", query: { discToc: toc } },
    { field: "albumDetails", query: { discToc: toc, externalId: edition.id } },
  ]);
  await search.getByRole("button", { name: "填入专辑" }).click();
  await expect(editor.getByLabel("专辑名", { exact: true })).toHaveValue(edition.title);
  await expect(editor.getByLabel("专辑内容")).toHaveValue("");
  await expect(editor.getByLabel("曲名", { exact: true }).nth(0)).toHaveValue("晚风序曲");
  await expect(editor.getByLabel("曲名", { exact: true }).nth(1)).toHaveValue("晨间小调");
  await editor.getByRole("button", { name: "创建专辑", exact: true }).click();
  await expect(page.getByRole("heading", { name: edition.title, exact: true })).toBeVisible();
  expect(submissions).toHaveLength(1);
  expect(submissions[0]).toMatchObject({ contentType: type.id, title: edition.title, discToc: toc, description: "",
    discs: [{ number: 1, tracks: [{ number: 1, title: "晚风序曲" }, { number: 2, title: "晨间小调" }] }],
    credits: [{ role: "artist", name: edition.artist }] });
});
