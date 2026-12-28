import { expect, test, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import type { ContentType, Work, WorkInput } from "../../src/api/works";
import { routeApi } from "../fixtures/control-mock";

let server: PreviewServer;
const origin = "http://127.0.0.1:18186";
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 18186, strictPort: true } });
});
test.afterAll(async () => {
  await new Promise<void>((resolve) => server?.httpServer.close(() => resolve()));
});

const types: ContentType[] = [
  { id: "cd_album", name: "CD专辑", library: { order: 10, icon: "disc", trackListOptional: true }, creditRoles: [{ id: "artist", name: "艺术家" }], externalIdNamespaces: [] },
  { id: "asmr", name: "ASMR", library: { order: 20, icon: "headphones", trackListOptional: false }, creditRoles: [{ id: "circle", name: "社团" }, { id: "voice_actor", name: "声优" }],
    externalIdNamespaces: [{ id: "dlsite", name: "作品编号" }] },
  { id: "spoken", name: "演播作品", library: { order: 40, icon: "album", trackListOptional: false }, creditRoles: [{ id: "reader", name: "朗读者" }],
    externalIdNamespaces: [{ id: "book_number", name: "书籍编号" }] },
].map((type) => ({ ...type, pluginId: `example.${type.id}`, pluginVersion: "0.1.0", description: "", views: ["work-list", "work-detail"] }));

function fixture(id: string, title: string, contentType = "asmr"): Work {
  return { workId: id, title, contentType, description: "雨声中的夜晚。", credits: [{ role: "circle", name: "雨夜社" }],
    externalIds: [{ namespace: "dlsite", value: "RJ123456" }], tags: ["雨声"], revision: 1, showInTrackList: false,
    createdAt: "2026-10-22T01:00:00Z", updatedAt: "2026-10-22T01:00:00Z" };
}

async function mock(page: Page) {
  const state = {
    works: [fixture("one", "雨夜故事一"), fixture("two", "雨夜故事二"), fixture("music", "钢琴专辑", "music")],
    writes: [] as { method: string; key: string | undefined; body: Record<string, unknown> }[],
    lists: [] as URL[], failWrites: 0, conflict: false,
    writeGate: null as Promise<void> | null,
    replyFailure: null as "network" | "gateway" | "invalid" | null,
    replies: new Map<string, Work>(),
  };
  await routeApi(page, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    const method = request.method();
    if (path === "/health/ready") return route.fulfill({ json: { product: "MusicFS", ready: true, apiVersion: "1", instanceId: "works-test" } });
    if (path === "/auth/status") return route.fulfill({ json: { authenticated: true } });
    if (path === "/content-types") return route.fulfill({ json: { items: types } });
    if (path === "/works" && method === "GET") {
      state.lists.push(url);
      const matches = state.works.filter((work) => (!url.searchParams.get("contentType") || work.contentType === url.searchParams.get("contentType")) &&
        (!url.searchParams.get("q") || work.title.includes(url.searchParams.get("q")!)) &&
        (!url.searchParams.get("tag") || work.tags.includes(url.searchParams.get("tag")!)));
      const start = url.searchParams.has("after") ? matches.findIndex((work) => work.workId === url.searchParams.get("after")) + 1 : 0;
      const items = matches.slice(start, start + 1);
      return route.fulfill({ json: { items, nextAfter: start + 1 < matches.length ? items[0].workId : null } });
    }
    if ((path.endsWith("/packages") || path.endsWith("/scraped-fields")) && method === "GET") return route.fulfill({ json: { items: [] } });
    if (path.startsWith("/works/") && method === "GET") {
      const work = state.works.find((item) => item.workId === decodeURIComponent(path.slice(7)));
      return work ? route.fulfill({ json: work }) : route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND" } } });
    }
    if ((path === "/works" && method === "POST") || (path.startsWith("/works/") && method === "PUT")) {
      const body = request.postDataJSON();
      const key = request.headers()["idempotency-key"];
      state.writes.push({ method, body, key });
      if (state.writeGate) await state.writeGate;
      const previous = state.replies.get(key);
      if (previous) return route.fulfill({ json: previous });
      const reply = (work: Work, status = 200) => {
        state.replies.set(key, structuredClone(work));
        const failure = state.replyFailure;
        state.replyFailure = null;
        if (failure === "network") return route.abort("connectionfailed");
        if (failure === "gateway") return route.fulfill({ status: 502, json: { error: { code: "GATEWAY_ERROR" } } });
        if (failure === "invalid") return route.fulfill({ status, contentType: "application/json", body: "{invalid" });
        return route.fulfill({ status, json: work });
      };
      if (state.failWrites > 0) {
        state.failWrites--;
        return route.fulfill({ status: 400, json: { error: { code: "INVALID_ARGUMENT" } } });
      }
      if (method === "POST") {
        const work = { ...fixture("created", ""), ...body as WorkInput };
        state.works.push(work);
        return reply(work, 201);
      }
      const work = state.works.find((item) => item.workId === decodeURIComponent(path.slice(7)))!;
      if (state.conflict) {
        work.title = "其他窗口保存的标题";
        work.revision++;
        state.conflict = false;
        return route.fulfill({ status: 409, json: { error: { code: "CONFLICT" } } });
      }
      const { expectedRevision, ...fields } = body;
      expect(expectedRevision).toBe(work.revision);
      Object.assign(work, fields, { revision: work.revision + 1 });
      return reply(work);
    }
    return route.fulfill({ json: { items: [], nextCursor: null, nextAfter: null, libraryRevision: "1" } });
  });
  return state;
}

test("work categories preserve filters across pages and expose readable detail", async ({ page }, info) => {
  const state = await mock(page);
  await page.goto(`${origin}/#/works`);
  await page.getByRole("button", { name: "展开作品库", exact: true }).click();
  await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "ASMR", exact: true }).click();
  await expect(page).toHaveURL(/contentType=asmr$/);
  await page.getByLabel("作品关键词", { exact: true }).fill("雨夜");
  await page.getByLabel("标签筛选", { exact: true }).fill("雨声");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  await expect(page).toHaveURL(/q=.*&tag=/);
  await expect.poll(() => state.lists.at(-1)?.searchParams.get("tag")).toBe("雨声");
  await expect(page.getByRole("heading", { name: "雨夜故事一", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "加载更多作品" }).click();
  await expect(page.getByRole("heading", { name: "雨夜故事二", exact: true })).toBeVisible();
  const last = state.lists.at(-1)!;
  expect(Object.fromEntries(last.searchParams)).toMatchObject({ contentType: "asmr", q: "雨夜", tag: "雨声", after: "one" });
  await page.screenshot({ path: info.outputPath("works-list-desktop.png") });
  await page.getByRole("link").filter({ has: page.getByRole("heading", { name: "雨夜故事一", exact: true }) }).click();
  await expect(page.getByRole("heading", { name: "作品署名", exact: true })).toBeVisible();
  await expect(page.getByText("RJ123456", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("work-detail-mobile.png") });
});

test("a declared album track list previews in source order and saves only on selection", async ({ page }) => {
  const state = await mock(page);
  const pluginId = "example.discography";
  const result = { id: "R1", title: "夜间音声", tracks: [{ disc: 1, number: 2, title: "第二轨" }, { disc: 2, number: 1, title: "第二碟" }] };
  let applied = false;
  const attempts: string[] = [];
  await page.route("**/api/v1/scrapers", (route) => route.fulfill({ json: { items: [
    { type: "scraper", pluginId, name: "Discography", fields: ["albumDetails", "albumTracks"], available: true },
    { type: "scraper", pluginId: "disabled", name: "Offline", fields: ["lyrics"], available: false },
    { type: "scraper", pluginId: "external", name: "Work shop", fields: ["workDetails"], available: true,
      externalIdNamespace: "dlsite", requiresExternalId: true },
  ] } }));
  await page.route("**/api/v1/scrapers/*/search", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ field: "albumTracks", query: { title: "雨夜故事一" } });
    return route.fulfill({ json: { items: [{ ...result, candidateToken: "signed" }] } });
  });
  await page.route("**/api/v1/works/one/scraped-fields", (route) => route.fulfill({
    json: { items: applied ? [{ pluginId, field: "albumTracks", item: result }] : [] },
  }));
  await page.route("**/api/v1/works/one/scraped-fields/albumTracks", async (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataJSON()).toEqual({ expectedRevision: 1, pluginId, candidateToken: "signed" });
    attempts.push(route.request().headers()["idempotency-key"]);
    if (!applied) {
      applied = true; state.works[0].revision++;
      return route.abort("connectionfailed");
    }
    return route.fulfill({ json: { revision: 2 } });
  });
  await page.goto(`${origin}/#/works/one`);
  await page.getByRole("button", { name: "搜索在线资料" }).click();
  const dialog = page.getByRole("dialog", { name: "搜索在线资料" });
  const sourceChoice = dialog.getByRole("combobox", { name: "资料来源", exact: true });
  await expect(sourceChoice).toHaveValue("external");
  await expect(dialog.getByLabel("来源编号", { exact: true })).toHaveValue("RJ123456");
  await sourceChoice.selectOption("disabled");
  await expect(dialog.getByRole("button", { name: "搜索", exact: true })).toBeDisabled();
  await sourceChoice.selectOption(pluginId);
  await dialog.getByRole("combobox", { name: "刮削内容", exact: true }).selectOption("albumTracks");
  await dialog.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(dialog.getByRole("list", { name: "专辑曲目" }).getByRole("listitem")).toHaveCount(2);
  expect(applied).toBe(false);
  await dialog.getByRole("button", { name: "选用这项资料" }).click();
  await dialog.getByRole("button", { name: "重试确认保存" }).click();
  expect(attempts[0]).toBeTruthy();
  expect(attempts).toEqual([attempts[0], attempts[0]]);
  await expect(dialog).toHaveCount(0);
  const saved = page.getByRole("region", { name: "刮削资料" });
  await saved.getByText("专辑曲目", { exact: true }).click();
  await expect(saved.getByRole("listitem").nth(0)).toContainText("1.2第二轨");
  await expect(saved.getByRole("listitem").nth(1)).toContainText("2.1第二碟");
});

test("creation and editing use declared metadata and stable retry keys", async ({ page }) => {
  const state = await mock(page);
  await page.goto(`${origin}/#/works?contentType=spoken`);
  await page.getByRole("button", { name: "新建作品", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "新建作品", exact: true });
  await expect(dialog.getByLabel("内容类型", { exact: true })).toHaveValue("spoken");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByLabel("作品标题", { exact: true }).fill("林间故事");
  await dialog.getByRole("button", { name: "添加署名" }).click();
  await expect(dialog.getByLabel("署名角色 1", { exact: true })).toHaveValue("reader");
  await expect(dialog.getByRole("option", { name: "朗读者", exact: true })).toHaveCount(1);
  await dialog.getByLabel("署名名称 1", { exact: true }).fill("甲读者");
  await dialog.getByRole("button", { name: "添加编号" }).click();
  await dialog.getByLabel("编号值 1", { exact: true }).fill("BOOK-1");
  await dialog.getByLabel("标签（每行一个）", { exact: true }).fill("故事\n森林");
  state.failWrites = 1;
  await dialog.getByRole("button", { name: "创建作品", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "创建作品", exact: true }).click();
  await expect(page.getByRole("heading", { name: "林间故事", exact: true })).toBeVisible();
  expect(state.writes[0].key).toBeTruthy();
  expect(state.writes[0].key).toBe(state.writes[1].key);
  expect(state.writes[1].body).toMatchObject({ contentType: "spoken", credits: [{ role: "reader", name: "甲读者" }],
    externalIds: [{ namespace: "book_number", value: "BOOK-1" }], tags: ["故事", "森林"] });
  await page.getByRole("button", { name: "编辑作品资料", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "编辑作品资料", exact: true });
  await expect(edit.getByLabel("内容类型", { exact: true })).toBeDisabled();
  await edit.getByLabel("作品标题", { exact: true }).fill("林间故事修订");
  state.failWrites = 1;
  await edit.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(edit.getByRole("alert")).toBeVisible();
  await edit.getByLabel("作品标题", { exact: true }).fill("林间故事再修订");
  await edit.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.getByRole("heading", { name: "林间故事再修订", exact: true })).toBeVisible();
  expect(state.writes[2].key).not.toBe(state.writes[3].key);
  expect(state.writes[3].body.expectedRevision).toBe(1);
  expect(state.writes[3].body).not.toHaveProperty("contentType");
});

test("conflicting updates require an explicit refresh and preserve the newer record", async ({ page }) => {
  const state = await mock(page);
  await page.goto(`${origin}/#/works/one`);
  await page.getByRole("button", { name: "编辑作品资料", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "编辑作品资料", exact: true });
  await dialog.getByLabel("作品标题", { exact: true }).fill("过期修改");
  state.conflict = true;
  await dialog.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("请刷新最新资料后重新编辑");
  await expect(dialog.getByLabel("作品标题", { exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "刷新最新资料", exact: true }).click();
  await expect(page.getByRole("heading", { name: "其他窗口保存的标题", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
});

test("CD albums exist before import and keep their track-list preference across edits", async ({ page }) => {
  const state = await mock(page);
  await page.goto(`${origin}/#/works?contentType=cd_album`);
  await page.getByRole("button", { name: "创建专辑", exact: true }).click();
  const create = page.getByRole("dialog", { name: "新建专辑", exact: true });
  await expect(create.getByLabel("内容类型", { exact: true })).toHaveCount(0);
  await expect(create.getByRole("textbox", { name: "专辑内容", exact: true })).toBeVisible();
  const option = "在曲目列表中显示本专辑的曲目";
  await expect(create.getByRole("checkbox", { name: option })).not.toBeChecked();
  await create.getByLabel("专辑名", { exact: true }).fill("未导入的 CD");
  await create.getByRole("checkbox", { name: option }).check();
  await create.getByRole("button", { name: "创建专辑", exact: true }).click();
  await expect(page.getByRole("heading", { name: "未导入的 CD", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "导入本地副本", exact: true })).toHaveCount(0);
  expect(state.writes[0].body).toMatchObject({ contentType: "cd_album", showInTrackList: true });
  await page.getByRole("link", { name: "返回作品库" }).click();
  await page.getByRole("link").filter({ has: page.getByRole("heading", { name: "未导入的 CD" }) }).click();
  await page.getByRole("button", { name: "编辑作品资料", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "编辑作品资料", exact: true });
  await expect(edit.getByRole("checkbox", { name: option })).toBeChecked();
  await edit.getByRole("checkbox", { name: option }).uncheck();
  await edit.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.getByText("曲目仅在本专辑中显示", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("曲目仅在本专辑中显示", { exact: true })).toBeVisible();
  expect(state.writes[1].body).toMatchObject({ showInTrackList: false, expectedRevision: 1 });
});

test("a CD draft restores only a confirmed existing folder and reads its album metadata on request", async ({ page }) => {
  await mock(page);
  const root = { providerInstanceId: "rip-source", rootId: "disc-root", path: "." };
  const requests: string[] = [];
  let available = true;
  await page.route("**/api/v1/cd-album-draft/package-sources", route => route.fulfill({ json: {
    items: [{ providerInstanceId: root.providerInstanceId, name: "抓轨来源", roots: [{ id: root.rootId, name: "抓轨目录" }] }],
  } }));
  await page.route("**/api/v1/cd-album-draft/package-directories?**", route => {
    const path = new URL(route.request().url()).searchParams.get("path");
    if (path === "Disc 1" && !available) return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND" } } });
    return route.fulfill({ json: { path, directories: path === "." && available ? [{ name: "Disc 1", path: "Disc 1" }] : [] } });
  });
  await page.route("**/api/v1/cd-album-draft/inspect", route => {
    expect(route.request().postDataJSON()).toEqual({ ...root, path: "Disc 1", kind: "cd_dump" });
    requests.push("Disc 1");
    return route.fulfill({ json: { title: "夜曲", description: "第二版", credits: [{ role: "artist", name: "小林" }] } });
  });
  await page.goto(`${origin}/#/works?contentType=cd_album`);
  const open = page.getByRole("button", { name: "创建专辑", exact: true });
  await open.click();
  const editor = page.getByRole("dialog", { name: "新建专辑", exact: true });
  const inspect = editor.getByRole("button", { name: "自动配置", exact: true });
  const choose = editor.getByRole("button", { name: "选择目录", exact: true });
  await expect(inspect).toBeDisabled();
  await choose.click();
  await editor.getByRole("button", { name: "进入目录 Disc 1", exact: true }).click();
  await editor.getByRole("button", { name: "选择当前目录", exact: true }).click();
  await expect(inspect).toBeEnabled();
  expect(requests).toHaveLength(0);
  await inspect.click();
  await expect(editor.getByLabel("专辑名", { exact: true })).toHaveValue("夜曲");
  await expect(editor.getByRole("textbox", { name: "专辑内容", exact: true })).toHaveValue("第二版");
  await editor.getByRole("button", { name: "取消", exact: true }).click();
  await open.click();
  await expect(inspect).toBeEnabled();
  expect(requests).toHaveLength(1);
  await editor.getByRole("button", { name: "取消", exact: true }).click();
  available = false;
  await open.click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await expect(inspect).toBeDisabled();
  await choose.click();
  await editor.getByRole("button", { name: "选择当前目录", exact: true }).click();
  await editor.getByRole("button", { name: "清除目录", exact: true }).click();
  await expect(inspect).toBeDisabled();
});

test("finishing a submitted work after leaving does not return to the old editor", async ({ page }) => {
  const state = await mock(page);
  let finishWrite!: () => void;
  state.writeGate = new Promise<void>((resolve) => { finishWrite = resolve; });
  await page.goto(`${origin}/#/library`);
  const library = page.getByRole("button", { name: /^(展开|收起)作品库$/ });
  await expect(library).toBeVisible();
  if (await library.getAttribute("aria-expanded") === "false") await library.click();
  await page.getByRole("navigation", { name: "主导航", exact: true }).getByRole("link", { name: "ASMR", exact: true }).click();
  await page.getByRole("button", { name: "创建 ASMR 作品", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "创建 ASMR 作品", exact: true });
  await editor.getByLabel("作品标题", { exact: true }).fill("后台完成的作品");
  await editor.getByRole("button", { name: "创建 ASMR 作品", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  await page.goBack();
  await expect(page).toHaveURL(/#\/library$/);
  await expect(editor).toHaveCount(0);
  const response = page.waitForResponse((value) => value.url().endsWith("/api/v1/works") && value.request().method() === "POST");
  finishWrite();
  await (await response).finished();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page).toHaveURL(/#\/library$/);
  expect(state.works.find((work) => work.workId === "created")?.title).toBe("后台完成的作品");
  expect(state.writes).toHaveLength(1);
});

test("uncertain committed saves lock original content and replay without duplicate writes", async ({ page }) => {
  const state = await mock(page);
  await page.goto(`${origin}/#/works?contentType=asmr`);
  for (const [index, failure] of (["network", "gateway", "invalid"] as const).entries()) {
    const editing = index > 0;
    await page.getByRole("button", { name: editing ? "编辑作品资料" : "创建 ASMR 作品", exact: true }).click();
    const editor = page.getByRole("dialog", { name: editing ? "编辑作品资料" : "创建 ASMR 作品", exact: true });
    const title = `等待确认的作品 ${index}`;
    await editor.getByLabel("作品标题", { exact: true }).fill(title);
    state.replyFailure = failure;
    const before = state.writes.length;
    await editor.getByRole("button", { name: editing ? "保存修改" : "创建 ASMR 作品", exact: true }).click();
    await expect(editor.getByRole("alert")).toContainText("暂时无法确认保存结果");
    await expect(editor.getByLabel("作品标题", { exact: true })).toBeDisabled();
    await expect(editor.getByLabel("作品简介", { exact: true })).toBeDisabled();
    await expect(editor.getByRole("button", { name: "添加署名", exact: true })).toBeDisabled();
    await expect(editor.getByRole("button", { name: "关闭并刷新查看", exact: true })).toBeEnabled();
    expect(state.works.filter((work) => work.workId === "created")).toHaveLength(1);
    await editor.getByRole("button", { name: "重试确认保存", exact: true }).click();
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    expect(state.writes).toHaveLength(before + 2);
    expect(state.writes[before].key).toBe(state.writes[before + 1].key);
    expect(state.writes[before].body).toEqual(state.writes[before + 1].body);
    expect(state.works.filter((work) => work.workId === "created")).toHaveLength(1);
    expect(state.works.find((work) => work.workId === "created")?.revision).toBe(index + 1);
  }
});

test("existing music works remain readable by ID after the plugin is retired", async ({ page }) => {
  await mock(page);
  await page.goto(`${origin}/#/works/music`);
  await expect(page.getByRole("heading", { name: "钢琴专辑", exact: true })).toBeVisible();
  await expect(page.getByText("此作品的内容类型当前不可用，已有资料可以阅读，编辑暂不可用。", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "编辑作品资料", exact: true })).toBeDisabled();
});

test("retired metadata remains visible on an existing ASMR work", async ({ page }) => {
  const state = await mock(page);
  state.works[0].credits[0].role = "retired_role";
  state.works[0].externalIds[0].namespace = "retired_source";
  await page.goto(`${origin}/#/works/one`);
  await page.getByRole("button", { name: "编辑作品资料", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑作品资料", exact: true });
  await expect(editor.getByLabel("署名角色 1", { exact: true })).toHaveValue("retired_role");
  await expect(editor.getByLabel("编号来源 1", { exact: true })).toHaveValue("retired_source");
  await expect(editor.getByText("有署名角色或编号来源已不在当前内容类型声明中，请调整或移除后保存。", { exact: true })).toBeVisible();
});
