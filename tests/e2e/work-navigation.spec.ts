import { catalogResponse } from "../fixtures/music-catalog";
import { routeApi } from "../fixtures/control-mock";
import { expect, test, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import type { ContentType, Work } from "../../src/api/works";
import { playback, track } from "../fixtures/dto";
import { audioFixture } from "../fixtures/audio";
import { packagePNG } from "../fixtures/work-packages";

let server: PreviewServer;
let origin: string;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Preview address unavailable");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => { await new Promise<void>((resolve) => server?.httpServer.close(() => resolve())); });

const types: ContentType[] = [
  { id: "archive", name: "归档作品" },
  { id: "radio", name: "电台", library: { order: 30, icon: "radio", trackListOptional: false } },
  { id: "asmr", name: "ASMR", library: { order: 20, icon: "headphones", trackListOptional: false } },
  { id: "spoken", name: "演播作品", library: { order: 40, icon: "album", trackListOptional: false } },
  { id: "cd_album", name: "CD专辑", library: { order: 10, icon: "disc", trackListOptional: true } },
].map((type) => ({ ...type, pluginId: `example.${type.id}`, pluginVersion: "0.1.0", description: "作品分类的插件说明",
  creditRoles: [], externalIdNamespaces: [], views: ["work-list", "work-detail"] }));
function work(workId: string, title: string, contentType: string): Work {
  return { workId, title, contentType, description: "按目录收藏的本地作品。", credits: [], externalIds: [], tags: ["收藏"],
    revision: 1, showInTrackList: false, createdAt: "2026-10-22T01:00:00Z", updatedAt: "2026-10-22T01:00:00Z" };
}
const works = [work("asmr", "雨夜音声", "asmr"), work("piano", "钢琴电台访谈", "radio"),
  work("cd", "钢琴 CD 专辑", "cd_album"), work("radio", "深夜节目", "radio"), work("spoken", "林间演播", "spoken")];

async function mockNavigation(page: Page) {
  const state = { types: [...types], works: [...works], lists: [] as URL[], creates: [] as unknown[], deletes: [] as string[] };
  await page.addInitScript(() => {
    const key = `musicfs:${encodeURIComponent(location.origin + "/api/v1")}:preferences`;
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ theme: "dark" }));
  });
  const audio = audioFixture();
  await routeApi(page, async (route) => {
    const request = route.request(), url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    if (path.endsWith("/stream")) return route.fulfill({ contentType: "audio/wav", body: audio });
    if (path === "/health/ready") return route.fulfill({ json: { product: "MusicFS", ready: true, apiVersion: "1", instanceId: "work-navigation" } });
    if (path === "/auth/status") return route.fulfill({ json: { authenticated: true } });
    if (path === "/content-types") return route.fulfill({ json: { items: state.types } });
    if (path === "/works") {
      state.lists.push(url);
      const items = state.works.filter((item) => (!url.searchParams.get("contentType") || item.contentType === url.searchParams.get("contentType")) &&
        (!url.searchParams.get("q") || item.title.includes(url.searchParams.get("q")!)) &&
        (!url.searchParams.get("tag") || item.tags.includes(url.searchParams.get("tag")!)));
      return route.fulfill({ json: { items, nextAfter: null } });
    }
    const catalog = catalogResponse(path, [{ ...track, displayName: "导航测试.wav" }]);
    if (catalog) return route.fulfill({ json: catalog });
    if (path === "/playback/sessions" && request.method() === "POST") {
      state.creates.push(request.postDataJSON());
      return route.fulfill({ json: { ...playback("navigation"), outputProfile: { ...playback().outputProfile, channels: 1 } } });
    }
    if (path.startsWith("/playback/sessions/") && request.method() === "DELETE") {
      state.deletes.push(path);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: { items: [], nextCursor: null, nextAfter: null, libraryRevision: "1" } });
  });
  return state;
}
const navigation = (page: Page) => page.getByRole("navigation", { name: "主导航", exact: true });
const child = (page: Page, name: string | RegExp) => navigation(page).getByRole("link", { name, exact: typeof name === "string" });
const expand = (page: Page) => navigation(page).getByRole("button", { name: "展开作品库", exact: true }).click();
async function selected(page: Page, name: string | RegExp) {
  await expect(child(page, name)).toHaveAttribute("aria-current", "page");
  await expect(navigation(page).locator('a[aria-current="page"]')).toHaveCount(1);
}

test("the whole library row toggles without navigating and restores its state after refresh", async ({ page }, info) => {
  await mockNavigation(page);
  await page.goto(`${origin}/#/library`);
  await expect(child(page, "ASMR")).toBeHidden();
  await expect(navigation(page).getByRole("button", { name: "展开作品库", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(navigation(page).getByRole("button", { name: "展开作品库", exact: true })).toHaveJSProperty("tagName", "BUTTON");
  await expect(child(page, "作品库")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "播放 导航测试.wav", exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("default-collapsed.png") });
  await navigation(page).getByRole("button", { name: "展开作品库", exact: true }).getByText("作品库", { exact: true }).click();
  await expect(child(page, "ASMR")).toBeVisible();
  await expect(child(page, "演播作品")).toBeVisible();
  await expect(child(page, "全部作品")).toHaveCount(0);
  await expect(child(page, "专辑")).toHaveCount(0);
  expect(await navigation(page).locator('#work-library-navigation a').evaluateAll((links) =>
    links.map((link) => link.getAttribute("aria-label")))).toEqual(["曲目列表", "CD专辑", "ASMR", "电台", "演播作品"]);
  await navigation(page).getByRole("button", { name: "收起作品库", exact: true }).getByText("作品库", { exact: true }).click();
  await expect(child(page, "ASMR")).toBeHidden();
  await expect(page).toHaveURL(/#\/library$/);
  await navigation(page).getByRole("button", { name: "展开作品库", exact: true }).locator("svg").last().click();
  await expect(child(page, "ASMR")).toBeVisible();
  await expect(page).toHaveURL(/#\/library$/);
  const collapse = navigation(page).getByRole("button", { name: /收起作品库/ });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await collapse.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/library$/);
  await expect(child(page, "ASMR")).toBeHidden();
  await expand(page);
  await expect(child(page, "ASMR")).toBeVisible();
  await page.reload();
  await expect(navigation(page).getByRole("button", { name: /收起作品库/ })).toHaveAttribute("aria-expanded", "true");
  await expect(child(page, "ASMR")).toBeVisible();
  await navigation(page).getByRole("button", { name: /收起作品库/ }).click();
  await page.reload();
  await expect(navigation(page).getByRole("button", { name: /展开作品库/ })).toHaveAttribute("aria-expanded", "false");
  await expect(child(page, "ASMR")).toBeHidden();
  const collapsedRow = navigation(page).getByRole("button", { name: "展开作品库", exact: true });
  const rowBounds = await collapsedRow.boundingBox();
  expect(rowBounds).not.toBeNull();
  await collapsedRow.click({ position: { x: rowBounds!.width * 0.65, y: rowBounds!.height / 2 } });
  await expect(child(page, "电台")).toBeVisible();
  await expect(page).toHaveURL(/#\/library$/);
  await child(page, "电台").click();
  await expect(page).toHaveURL(/#\/works\?contentType=radio$/);
  await selected(page, "电台");
  await expect(page.getByRole("group", { name: "作品分类", exact: true })).toHaveCount(0);
  await navigation(page).getByRole("button", { name: /收起作品库/ }).click();
  const expandButton = navigation(page).getByRole("button", { name: /展开作品库/ });
  await expandButton.focus();
  await page.keyboard.press("Space");
  await expect(child(page, "ASMR")).toBeVisible();
  await selected(page, "电台");
});

test("sidebar categories match query filters and retain future registered content types", async ({ page }, info) => {
  const state = await mockNavigation(page);
  await page.goto(`${origin}/#/works?contentType=asmr&q=雨&tag=收藏`);
  await expand(page);
  await selected(page, "ASMR");
  await expect.poll(() => Object.fromEntries(state.lists.at(-1)?.searchParams ?? [])).toMatchObject({ contentType: "asmr", q: "雨", tag: "收藏" });
  await child(page, "电台").click();
  await selected(page, "电台");
  await expect(page.getByRole("heading", { name: "深夜节目", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "雨夜音声", exact: true })).toHaveCount(0);
  await child(page, "CD专辑").click();
  await expect(page).toHaveURL(/#\/works\?contentType=cd_album$/);
  await selected(page, "CD专辑");
  await page.getByLabel("作品关键词", { exact: true }).fill("钢琴");
  await page.getByLabel("标签筛选", { exact: true }).fill("收藏");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  await expect.poll(() => Object.fromEntries(state.lists.at(-1)?.searchParams ?? [])).toMatchObject({ contentType: "cd_album", q: "钢琴", tag: "收藏" });
  expect(state.lists.at(-1)?.searchParams.has("packageKind")).toBe(false);
  await expect(page.getByRole("heading", { name: "钢琴 CD 专辑", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "钢琴电台访谈", exact: true })).toHaveCount(0);
  await selected(page, "CD专辑");
  await expect(page.getByRole("group", { name: "作品分类", exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("work-navigation-desktop-dark.png") });
  await child(page, "演播作品").click();
  await expect(page).toHaveURL(/#\/works\?contentType=spoken$/);
  await selected(page, "演播作品");
  await expect(page.getByRole("heading", { name: "林间演播", exact: true })).toBeVisible();
  state.types = types.filter((type) => type.id !== "cd_album");
  await page.reload();
  await expect(child(page, "CD专辑")).toHaveCount(0);
  await expect(child(page, "演播作品")).toBeVisible();
});

test("built-in work libraries show the title below the cover and the create action at the right of the filters", async ({ page }) => {
  const state = await mockNavigation(page);
  const coverURL = "https://covers.example.test/rain.png";
  const missingCoverURL = "https://covers.example.test/missing.png";
  state.works = works.map((item) => item.workId === "asmr" ? { ...item, coverPath: coverURL } :
    item.workId === "radio" ? { ...item, coverPath: missingCoverURL } : item);
  await page.route(coverURL, (route) => route.fulfill({ contentType: "image/png", body: packagePNG }));
  await page.route(missingCoverURL, (route) => route.fulfill({ status: 404 }));
  await page.setViewportSize({ width: 1600, height: 900 });
  for (const [id, name, title, action] of [
    ["cd_album", "CD专辑", "钢琴 CD 专辑", "创建专辑"],
    ["asmr", "ASMR", "雨夜音声", "创建 ASMR 作品"],
    ["radio", "电台", "深夜节目", "创建电台"],
  ]) {
    await page.goto(`${origin}/#/works?contentType=${id}`);
    const library = page.getByRole("region", { name, exact: true });
    const filters = library.locator("form").first();
    const create = library.getByRole("button", { name: action, exact: true });
    await expect(create).toBeVisible();
    await expect(library.getByText("作品分类的插件说明")).toHaveCount(0);
    const controls = ["筛选", "瀑布流视图", "列表视图", "卡片视图", "刷新列表", action];
    for (const [index, control] of controls.entries()) {
      await expect(filters.getByRole("button").nth(index)).toHaveAccessibleName(control);
    }
    await expect(filters.getByRole("button", { name: "瀑布流视图" })).toHaveAttribute("aria-pressed", "true");
    const refresh = (await library.getByRole("button", { name: "刷新列表" }).boundingBox())!;
    const button = (await create.boundingBox())!;
    const list = (await library.boundingBox())!;
    expect(button.x).toBeGreaterThan(refresh.x + refresh.width);
    expect(Math.abs(button.y + button.height - refresh.y - refresh.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(button.x + button.width - list.x - list.width)).toBeLessThanOrEqual(1);

    const card = library.getByRole("link", { name: title, exact: true });
    await expect(card).toHaveText(title);
    const cover = card.locator(".work-cover");
    if (id === "asmr") await expect(cover.locator("img")).toHaveJSProperty("naturalWidth", 1);
    else await expect(cover.locator("svg")).toBeVisible();
    const image = (await cover.boundingBox())!;
    const heading = (await card.getByRole("heading", { name: title, exact: true }).boundingBox())!;
    expect(heading.y).toBeGreaterThanOrEqual(image.y + image.height - 1);

    await create.click();
    const dialog = page.getByRole("dialog", { name: id === "cd_album" ? "新建专辑" : action, exact: true });
    await expect(dialog.getByRole("button", { name: action, exact: true })).toBeVisible();
  }
});

test("work view controls switch layouts and stay below the title while scrolling", async ({ page }) => {
  const state = await mockNavigation(page);
  state.works.push(...Array.from({ length: 48 }, (_, index) => work(`cd-${index}`, `光盘 ${index + 1}`, "cd_album")));
  await page.goto(`${origin}/#/works?contentType=cd_album`);
  const library = page.getByRole("region", { name: "CD专辑", exact: true });
  const collection = library.locator(".work-collection");
  const card = library.getByRole("link", { name: "钢琴 CD 专辑", exact: true });
  const scroll = page.locator("#page-scroll");
  await expect(card).toBeVisible();
  await expect(collection).toHaveAttribute("data-view", "masonry");
  for (const [name, view] of [["列表视图", "list"], ["卡片视图", "cards"], ["瀑布流视图", "masonry"]]) {
    const toggle = library.getByRole("button", { name, exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(collection).toHaveAttribute("data-view", view);
    const image = (await card.locator(".work-cover").boundingBox())!;
    const heading = (await card.getByRole("heading").boundingBox())!;
    if (view === "list") expect(heading.x).toBeGreaterThanOrEqual(image.x + image.width - 1);
    else expect(heading.y).toBeGreaterThanOrEqual(image.y + image.height - 1);
  }

  await scroll.evaluate((element) => { element.scrollTop = 600; });
  await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(400);
  const filters = library.locator("form").first();
  const top = (await scroll.boundingBox())!.y;
  const pinned = (await filters.boundingBox())!.y;
  expect(pinned).toBeGreaterThanOrEqual(top - 1);
  await scroll.evaluate((element) => { element.scrollTop += 240; });
  await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(700);
  expect(Math.abs((await filters.boundingBox())!.y - pinned)).toBeLessThanOrEqual(1);
  await expect(library.getByRole("button", { name: "创建专辑", exact: true })).toBeInViewport();
});

test("CD album menus open the selected work from the pointer, keyboard or more button", async ({ page }) => {
  const state = await mockNavigation(page);
  const album = work("second-cd", "弦乐 CD", "cd_album");
  album.coverPath = "/api/v1/works/second-cd/cover";
  state.works = state.works.map(item => item.workId === "cd" ? { ...item, coverPath: album.coverPath } : item);
  state.works.push(album);
  await page.route("**/api/v1/works/second-cd/cover", route => route.fulfill({ contentType: "image/png", body: packagePNG }));
  await page.route("**/api/v1/works/second-cd", (route) => {
    if (route.request().method() === "PUT") {
      expect(route.request().postDataJSON().expectedRevision).toBe(album.revision);
      album.title = route.request().postDataJSON().title;
      album.revision++;
    }
    return route.fulfill({ json: album });
  });
  await page.route("**/api/v1/scrapers", (route) => route.fulfill({ json: { items: [
    { type: "scraper", pluginId: "example.album", name: "Album", fields: ["albumDetails"], available: true },
  ] } }));
  const libraryURL = `${origin}/#/works?contentType=cd_album&q=CD`;
  await page.goto(libraryURL);
  const menu = page.getByRole("menu", { name: album.title, exact: true });
  const link = page.getByRole("link", { name: album.title, exact: true });
  const more = page.getByRole("button", { name: `${album.title} 的更多操作`, exact: true });
  await expect(link.locator("img")).toHaveJSProperty("naturalWidth", 1);
  await expect(page.getByRole("link", { name: "钢琴 CD 专辑", exact: true }).locator("img")).toHaveCount(0);
  await link.click({ button: "right" });
  await expect(menu.getByRole("menuitem")).toHaveText(["查看详情", "编辑作品资料", "搜索在线资料", "删除作品"]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await link.focus();
  await page.keyboard.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "搜索在线资料" }).click();
  const search = page.getByRole("dialog", { name: "搜索在线资料" });
  await expect(search.getByLabel("标题或关键词")).toHaveValue(album.title);
  await search.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page).toHaveURL(libraryURL);

  await page.getByRole("button", { name: "列表视图" }).click();
  await more.click();
  await page.getByLabel("作品关键词").click();
  await expect(menu).toHaveCount(0);
  await more.click();
  await menu.getByRole("menuitem", { name: "编辑作品资料" }).click();
  const editor = page.getByRole("dialog", { name: "编辑作品资料" });
  await expect(editor.getByLabel("作品标题")).toHaveValue(album.title);
  const newTitle = "修订版弦乐 CD";
  await editor.getByLabel("作品标题").fill(newTitle);
  await editor.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.getByRole("link", { name: newTitle, exact: true })).toBeVisible();
  await expect(page).toHaveURL(libraryURL);

  await page.getByRole("button", { name: "卡片视图" }).click();
  await page.getByRole("button", { name: `${newTitle} 的更多操作`, exact: true }).click();
  await page.getByRole("menu", { name: newTitle }).getByRole("menuitem", { name: "查看详情" }).click();
  await expect(page).toHaveURL(/#\/works\/second-cd\?contentType=cd_album$/);
  await expect(page.getByRole("heading", { name: newTitle, exact: true })).toBeVisible();
});

test("removing a work hides it until the user cleans up deleted records in settings", async ({ page }) => {
  const state = await mockNavigation(page);
  const deleted = new Set<string>();
  let cleanups = 0;
  await page.route("**/api/v1/works/asmr", route => {
    expect(route.request().method()).toBe("DELETE");
    deleted.add("asmr");
    state.works = state.works.filter(item => !deleted.has(item.workId));
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/v1/database/cleanup", route => {
    expect(route.request().method()).toBe("POST");
    cleanups++;
    const count = deleted.size;
    deleted.clear();
    return route.fulfill({ json: { deletedWorks: count } });
  });
  await page.goto(`${origin}/#/works?contentType=asmr`);
  const more = page.getByRole("button", { name: "雨夜音声 的更多操作" });
  await more.click();
  await page.getByRole("menuitem", { name: "删除作品" }).click();
  const dialog = page.getByRole("dialog", { name: "删除作品" });
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(more).toBeVisible();
  expect(deleted.size).toBe(0);
  await more.click();
  await page.getByRole("menuitem", { name: "删除作品" }).click();
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await expect(page.getByText("作品库还没有作品", { exact: true })).toBeVisible();
  await page.goto(`${origin}/#/settings?tab=about`);
  await page.getByRole("button", { name: "清理数据库", exact: true }).click();
  expect(cleanups).toBe(0);
  expect([...deleted]).toEqual(["asmr"]);
  await page.getByRole("dialog", { name: "清理数据库" }).getByRole("button", { name: "确认清理" }).click();
  await expect(page.getByText("已清理 1 部作品。", { exact: true })).toBeVisible();
  expect(cleanups).toBe(1);
  expect(deleted.size).toBe(0);
});

test("switching between tracks and work categories preserves the active player", async ({ page }) => {
  const state = await mockNavigation(page);
  await page.goto(`${origin}/#/works`);
  await expand(page);
  await child(page, "曲目列表").click();
  await selected(page, "曲目列表");
  await page.getByRole("button", { name: "播放 导航测试.wav", exact: true }).click();
  const audio = page.locator("audio");
  await expect.poll(() => audio.evaluate((element: HTMLAudioElement) => element.currentTime)).toBeGreaterThan(0.1);
  const original = await audio.elementHandle();
  const before = await audio.evaluate((element: HTMLAudioElement) => ({ time: element.currentTime, src: element.currentSrc }));
  await child(page, "ASMR").click();
  await selected(page, "ASMR");
  await expect(page.getByRole("heading", { name: "雨夜音声", exact: true })).toBeVisible();
  await child(page, "曲目列表").click();
  await expect(page).toHaveURL(/#\/library$/);
  await expect(page.getByRole("button", { name: "播放 导航测试.wav", exact: true })).toBeVisible();
  expect(await original!.evaluate((element) => element === document.querySelector("audio"))).toBe(true);
  const after = await audio.evaluate((element: HTMLAudioElement) => ({ time: element.currentTime, src: element.currentSrc, paused: element.paused }));
  expect(after.src).toBe(before.src);
  expect(after.time).toBeGreaterThanOrEqual(before.time);
  expect(after.paused).toBe(false);
  expect(state.creates).toHaveLength(1);
  expect(state.deletes).toHaveLength(0);
  await expect(page.getByRole("region", { name: "播放器", exact: true })).toContainText("导航测试.wav");
});

test("removed overview and album routes return to tracks without querying mixed works", async ({ page }) => {
  const state = await mockNavigation(page);
  for (const path of ["/works", "/works?contentType=music", "/works?tag=收藏"]) {
    await page.goto(`${origin}/#${path}`);
    await expect(page).toHaveURL(/#\/library$/);
  }
  expect(state.lists).toHaveLength(0);
});

test("work navigation remains reachable at 390 pixels without horizontal overflow", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNavigation(page);
  await page.goto(`${origin}/#/works?contentType=asmr`);
  await expand(page);
  await selected(page, "ASMR");
  const toggle = navigation(page).getByRole("button", { name: "收起作品库", exact: true });
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toBeInViewport();
  for (const name of ["曲目列表", "CD专辑", "ASMR", "电台", "演播作品"]) {
    const link = child(page, name);
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport();
    const bounds = await link.boundingBox();
    expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true);
  }
  await navigation(page).getByRole("button", { name: /收起作品库/ }).click();
  await expect(child(page, "ASMR")).toBeHidden();
  await navigation(page).getByRole("button", { name: /展开作品库/ }).click();
  await child(page, "CD专辑").click();
  await selected(page, "CD专辑");
  await child(page, "ASMR").click();
  await expect(page.getByRole("heading", { name: "雨夜音声", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("work-navigation-mobile-390.png") });
});
