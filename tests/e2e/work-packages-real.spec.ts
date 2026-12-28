import { waitControlResponse } from "../fixtures/control-probe";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { CDDirectoryInfo, PackageKind, PackagePreview, PackageSource, WorkPackage } from "../../src/api/work-packages";
import { audioFixture } from "../fixtures/audio";
import { packagePNG, packageText } from "../fixtures/work-packages";
import { instanceIds } from "../fixtures/plugins";
import { startDirectoryServer, type DirectoryTestServer } from "./directory-server";
import { login, waitPlaying, waitScan } from "./helpers";
import type { Work } from "../../src/api/works";
import type { PluginSettings } from "../../src/api/plugin-settings";

let server: DirectoryTestServer | undefined;
test.afterEach(async () => { await server?.stop(); server = undefined; });

async function addRoot(page: Page, server: DirectoryTestServer) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("region", { name: "本地音乐", exact: true }).getByRole("button", { name: "添加本地目录", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "添加本地目录", exact: true });
  await dialog.getByRole("button", { name: `展开目录 ${basename(server.locations.root)}`, exact: true }).click();
  await dialog.getByRole("checkbox", { name: `选择目录 ${basename(server.selectedRoot)}`, exact: true }).check();
  const [scan] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith(`/provider-instances/${instanceIds.local}/scan-jobs`) && response.request().method() === "POST"),
    dialog.getByRole("button", { name: "添加所选目录", exact: true }).click(),
  ]);
  expect(scan.ok(), await scan.text()).toBe(true);
  expect((await waitScan(page.request, server.origin, (await scan.json()).jobId)).status).toBe("succeeded");
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => {
    const value = await (await page.request.get(`${server.origin}/api/v1/provider-instances`)).json();
    return value.items.find((item: { id: string }) => item.id === instanceIds.local)?.availability;
  }).toBe("available");
}
async function importPackage(page: Page, workId: string, kind: PackageKind = "directory", reimport = false) {
  await page.getByRole("button", { name: reimport ? "重新导入" : "导入本地副本", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "导入本地副本", exact: true });
  if (!reimport) await dialog.getByRole("button", { name: "进入目录 RJ123456 雨夜", exact: true }).click();
  await dialog.getByLabel("副本类型", { exact: true }).selectOption(kind);
  const [response] = await Promise.all([
    page.waitForResponse((item) => item.url().endsWith(`/works/${workId}/package-previews`)),
    dialog.getByRole("button", { name: "预览当前目录", exact: true }).click(),
  ]);
  expect(response.status(), await response.text()).toBe(200);
  const preview = await response.json() as PackagePreview;
  expect(response.request().postDataJSON().kind).toBe(kind);
  expect(preview.package.kind).toBe(kind);
  await expect(dialog.getByText("02.wav", { exact: true })).toBeVisible();
  const [confirmed] = await Promise.all([
    page.waitForResponse((item) => item.url().endsWith(`/works/${workId}/packages`) && item.request().method() === "POST"),
    dialog.getByRole("button", { name: "确认导入", exact: true }).click(),
  ]);
  expect(confirmed.status(), await confirmed.text()).toBe(200);
  expect(confirmed.request().headers()["idempotency-key"]).toBeTruthy();
  expect(confirmed.request().postDataJSON()).toEqual({ previewId: preview.previewId });
  await expect(dialog).toHaveCount(0);
  return { preview, value: await confirmed.json() as WorkPackage };
}

test("real package import preserves nested tracks and attachment bytes through reimport and restart", async ({ page }, info) => {
  test.setTimeout(240_000);
  server = await startDirectoryServer();
  const packageRoot = join(server.selectedRoot, "RJ123456 雨夜");
  for (const folder of ["WAV/特典", "另一个版本"]) mkdirSync(join(packageRoot, folder), { recursive: true });
  const wave = resolve(import.meta.dirname, "../../../server/tests/testdata/audio/markers.wav");
  for (const name of ["WAV/01.wav", "WAV/特典/02.wav", "另一个版本/01.wav"]) copyFileSync(wave, join(packageRoot, name));
  writeFileSync(join(packageRoot, "封面.png"), packagePNG);
  writeFileSync(join(packageRoot, "说明.txt"), packageText);
  writeFileSync(join(packageRoot, "原始文档.pdf"), "%PDF-1.4\nPackage fixture\n%%EOF");
  await login(page, server);
  await addRoot(page, server);
  const created = await page.request.post(`${server.origin}/api/v1/works`, {
    headers: { Origin: server.origin, "Idempotency-Key": crypto.randomUUID() },
    data: { contentType: "asmr", title: "雨夜本地音声包", description: "两个版本与嵌套特典。", credits: [{ role: "circle", name: "雨夜社" }], externalIds: [], tags: [] },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { workId } = await created.json();
  await page.goto(`${server.origin}/#/works/${workId}`);
  const first = await importPackage(page, workId);
  expect(first.preview.counts).toEqual({ directories: 4, audio: 3, attachments: 3 });
  expect(first.value).toMatchObject({ workId, kind: "directory", revision: 1, relativePath: "RJ123456 雨夜" });
  const beforeCD = await page.request.get(`${server.origin}/api/v1/works?contentType=cd_album`);
  expect(beforeCD.status()).toBe(200);
  expect((await beforeCD.json()).items).toEqual([]);
  expect(first.value.nodes).toHaveLength(10);
  expect(first.value.nodes.filter((node) => node.kind === "audio").every((node) => node.track?.availability === "available" && !!node.sourceTrackId && !!node.assetId)).toBe(true);
  await expect(page.getByLabel("选择本地副本", { exact: true })).toHaveValue(first.value.packageId);
  await page.getByRole("button", { name: "目录 WAV 加入队列", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "已将 2 条音轨加入队列。" })).toBeVisible();
  const [playback] = await Promise.all([
    waitControlResponse(page, (item) => item.url().endsWith("/playback/sessions") && item.request().method() === "POST"),
    page.getByRole("button", { name: "播放目录 WAV", exact: true }).click(),
  ]);
  expect(playback.status(), await playback.text()).toBe(201);
  expect(playback.request().postDataJSON().sourceTrackId).toBe(first.value.nodes.find((node) => node.path === "WAV/01.wav")?.sourceTrackId);
  await waitPlaying(page);
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  const readHistory = async (suffix: string) => {
    const response = await page.request.get(`${server!.origin}/api/v1/library/${suffix}`);
    expect(response.status(), await response.text()).toBe(200);
    return (await response.json()).items;
  };
  await expect.poll(() => readHistory("content-history/asmr")).toEqual([expect.objectContaining({ workId })]);
  expect(await readHistory("recently-played")).toEqual([]);
  expect(await readHistory("content-history/radio")).toEqual([]);
  await page.getByRole("button", { name: "查看附件 说明.txt", exact: true }).click();
  let attachment = page.getByRole("dialog", { name: "附件：说明.txt", exact: true });
  await expect(attachment.locator("pre")).toHaveText(packageText);
  expect(await page.evaluate(() => (window as unknown as { attachmentExecuted?: boolean }).attachmentExecuted)).toBeUndefined();
  const textURL = await attachment.getByRole("link", { name: "下载附件", exact: true }).getAttribute("href");
  const downloadedText = await page.request.get(server.origin + textURL);
  expect(downloadedText.status()).toBe(200);
  expect(downloadedText.headers()["content-disposition"]).toContain("attachment");
  expect(await downloadedText.text()).toBe(packageText);
  await attachment.getByRole("button", { name: "关闭", exact: true }).click();
  const [image] = await Promise.all([
    page.waitForResponse((item) => item.url().includes("/attachments/") && !item.url().includes("download=1")),
    page.getByRole("button", { name: "查看附件 封面.png", exact: true }).click(),
  ]);
  expect(image.status()).toBe(200);
  const directImage = await page.request.get(image.url());
  expect(directImage.status()).toBe(200);
  expect(await directImage.body()).toEqual(packagePNG);
  attachment = page.getByRole("dialog", { name: "附件：封面.png", exact: true });
  await expect.poll(() => attachment.getByRole("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await attachment.getByRole("button", { name: "关闭", exact: true }).click();
  await page.screenshot({ path: info.outputPath("work-package-real-imported.png"), fullPage: true });

  // 修改真实文件后重复导入同一位置并变更副本类型，应更新原副本而非新建记录。
  const revisedText = `${packageText}\n第二次导入的说明。`;
  writeFileSync(join(packageRoot, "说明.txt"), revisedText);
  copyFileSync(wave, join(packageRoot, "WAV", "03.wav"));
  const second = await importPackage(page, workId, "cd_dump", true);
  expect(second.preview.counts.audio).toBe(4);
  expect(second.value).toMatchObject({ packageId: first.value.packageId, kind: "cd_dump", revision: 2 });
  const afterCD = await page.request.get(`${server.origin}/api/v1/works?contentType=cd_album`);
  expect(afterCD.status()).toBe(200);
  expect((await afterCD.json()).items).toEqual([]);
  await expect(page.getByLabel("选择本地副本", { exact: true }).locator("option")).toHaveCount(1);
  await expect(page.getByText("03.wav", { exact: true })).toBeVisible();
  await server.restart();
  await page.reload();
  await expect(page.getByText("03.wav", { exact: true })).toBeVisible();
  const persisted = await page.request.get(`${server.origin}/api/v1/works/${workId}/packages`);
  expect(persisted.status(), await persisted.text()).toBe(200);
  const saved = await persisted.json() as { items: WorkPackage[] };
  expect(saved.items).toHaveLength(1);
  expect(saved.items[0]).toMatchObject({ packageId: first.value.packageId, kind: "cd_dump", revision: 2, workId });
  expect(saved.items[0].nodes.find((node) => node.path === "WAV/03.wav")?.track?.availability).toBe("available");
  await page.getByRole("button", { name: "查看附件 说明.txt", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "附件：说明.txt", exact: true }).locator("pre")).toHaveText(revisedText);
  await page.goto(`${server.origin}/#/recent?type=asmr`);
  const tabs = page.getByRole("navigation", { name: "播放记录分类" });
  await expect(tabs.getByRole("button")).toHaveText(["音乐", "CD专辑", "ASMR", "电台"]);
  await expect(page.locator(".content-history").getByRole("link", { name: "雨夜本地音声包" })).toBeVisible();
  await tabs.getByRole("button", { name: "电台", exact: true }).click();
  await expect(page.getByRole("heading", { name: "暂无播放记录" })).toBeVisible();
  await info.attach("work-package-real-results", { body: JSON.stringify({ first, second, persisted: saved }, null, 2), contentType: "application/json" });
});

async function inspectRippedAlbum(page: Page, server: DirectoryTestServer, title: string) {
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

async function importRippedAlbum(page: Page, create: Locator, title: string) {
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

async function writeCover(page: Page, directory: string, width: number) {
  const png = await page.evaluate(size => {
    const canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = 2;
    return canvas.toDataURL("image/png").split(",")[1];
  }, width);
  writeFileSync(join(directory, "cover.png"), Buffer.from(png, "base64"));
}

test("real multi-disc CD keeps both track 01 sources distinct across import, restart and playback", async ({ page }) => {
  test.setTimeout(240_000);
  server = await startDirectoryServer({ cdRips: true });
  const title = "双碟现场";
  const tracks = ["序曲", "终章"].map((name, i) => ({
    number: i + 1, seconds: 12 + i, track: { number: 1, composer: "", title: name, source: `Disc ${i + 1}/01.wav` },
  }));
  for (const { number, seconds, track } of tracks) {
    const directory = join(server.secondSelectedRoot, title, `Disc ${number}`);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "01.wav"), audioFixture(seconds));
    writeFileSync(join(directory, "disc.cue"), `TITLE "Disc ${number}"\nPERFORMER "室内乐团"\nFILE "01.wav" WAVE\n  TRACK 01 AUDIO\n    TITLE "${track.title}"\n    INDEX 01 00:00:00\n`);
    await writeCover(page, directory, number + 1);
  }
  await login(page, server);
  const { create, draft } = await inspectRippedAlbum(page, server, title);
  expect(draft).not.toHaveProperty("discToc");
  expect(draft.discs).toMatchObject(tracks.map(({ number, track }) => ({
    number, tracks: [track], coverImage: expect.stringMatching(/^data:image\/jpeg;base64,/),
  })));
  for (const { number, track } of tracks) {
    await create.getByRole("button", { name: `Disc ${number}` }).click();
    await expect(create.getByLabel("曲名", { exact: true })).toHaveValue(track.title);
    await expect(create.getByRole("img", { name: "碟片封面" })).toHaveJSProperty("naturalWidth", number + 1);
  }
  tracks[1].track.title = "终章再奏";
  tracks[1].track.composer = "秋风";
  await create.getByLabel("曲名", { exact: true }).fill(tracks[1].track.title);
  await create.getByLabel("作曲", { exact: true }).fill(tracks[1].track.composer);
  const { work, imported } = await importRippedAlbum(page, create, title);
  expect(work.discs).toEqual(tracks.map(({ number, track }, i) => ({ ...draft.discs![i], number, tracks: [track] })));
  expect(imported).toMatchObject({ workId: work.workId, providerInstanceId: instanceIds.cdrip, kind: "cd_dump" });
  const ids = tracks.map(({ track }) => {
    const audio = imported.nodes.find(node => node.path === track.source);
    expect(audio?.track).toMatchObject({ availability: "available", title: track.title });
    expect(audio?.sourceTrackId).toBeTruthy();
    return audio!.sourceTrackId;
  });
  expect(ids[0]).not.toBe(ids[1]);

  await server.restart();
  await page.reload();
  const base = `${server.origin}/api/v1/works`;
  const summaries = await (await page.request.get(`${base}?contentType=cd_album`)).json();
  expect(summaries.items).toMatchObject([{ workId: work.workId, title }]);
  expect(summaries.items[0]).not.toHaveProperty("discs");
  const detail = await (await page.request.get(`${base}/${work.workId}`)).json();
  expect(detail.discs).toEqual(work.discs);
  expect(detail).not.toHaveProperty("discToc");
  const list = page.getByRole("region", { name: "分碟曲目" });
  for (const { number, seconds, track } of tracks) {
    await list.getByRole("button", { name: `Disc ${number}` }).click();
    await expect(list.locator("img")).toHaveJSProperty("naturalWidth", number + 1);
    const [playback] = await Promise.all([
      waitControlResponse(page, item => item.url().endsWith("/playback/sessions") && item.request().method() === "POST"),
      list.getByRole("button", { name: `播放音轨 ${track.title}` }).click(),
    ]);
    expect(playback.status(), await playback.text()).toBe(201);
    expect(playback.request().postDataJSON().sourceTrackId).toBe(ids[number - 1]);
    await expect(page.locator("audio")).toHaveJSProperty("duration", seconds);
    await waitPlaying(page);
  }
  await page.getByRole("button", { name: "编辑作品资料", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑作品资料" });
  await editor.getByRole("button", { name: "清空分碟" }).click();
  await page.getByRole("button", { name: "确认清空" }).click();
  const [cleared] = await Promise.all([
    page.waitForResponse(response => response.url() === `${base}/${work.workId}` && response.request().method() === "PUT"),
    editor.getByRole("button", { name: "保存修改" }).click(),
  ]);
  expect(cleared.status(), await cleared.text()).toBe(200);
  expect(cleared.request().postDataJSON()).toMatchObject({ expectedRevision: detail.revision, discs: [] });
  expect(await cleared.json()).not.toHaveProperty("discs");
  await expect(page.getByRole("list", { name: "副本目录" }).getByText("01.wav", { exact: true })).toHaveCount(2);
  await expect(list).toHaveCount(0);
});

test("CD visibility changes the music library while ASMR and radio keep their own recordings", async ({ page }) => {
  test.setTimeout(240_000);
  server = await startDirectoryServer({ cdRips: true });
  const origin = server.origin;
  const libraries = [
    { type: "cd_album", name: "CD专辑", title: "音乐光盘", file: "concert.wav" },
    { type: "asmr", name: "ASMR", title: "音声光盘", file: "rain.wav" },
    { type: "radio", name: "电台", title: "周末节目", file: "show.wav" },
  ];
  for (const library of libraries) {
    const dir = join(library.type === "cd_album" ? server.secondSelectedRoot : server.selectedRoot, library.title);
    mkdirSync(dir);
    copyFileSync(join(server.selectedRoot, "selected.wav"), join(dir, library.file));
    if (library.type === "cd_album") {
      writeFileSync(join(dir, "disc.cue"), `TITLE "${library.title}"\nPERFORMER "室内乐团"\nFILE "${library.file}" WAVE\n  TRACK 01 AUDIO\n    TITLE "序曲"\n    INDEX 01 00:00:00\n`);
      writeFileSync(join(dir, "rip.log"), "Exact Audio Copy\n1 | 0:00.00 | 0:30.00 | 0 | 2249\n");
      await writeCover(page, dir, 2);
    }
  }
  await login(page, server);
  const post = async (path: string, data: unknown, status: number) => {
    const response = await page.request.post(`${origin}/api/v1${path}`, {
      headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() }, data,
    });
    expect(response.status(), await response.text()).toBe(status);
    return response.json();
  };

  // 通过真实导入建立已归属的来源音轨。三种作品都使用光盘副本，测试内容分类独立于副本格式。
  const sources = new Map<string, string>();
  for (const library of libraries) {
    if (library.type === "cd_album") {
      const { create, draft } = await inspectRippedAlbum(page, server, library.title);
      expect(draft.description).toBe("01. 序曲");
      await expect(create.getByLabel("曲名", { exact: true })).toHaveValue("序曲");
      const { imported } = await importRippedAlbum(page, create, library.title);
      expect(imported.providerInstanceId).toBe(instanceIds.cdrip);
      const persisted = await page.request.get(`${origin}/api/v1/works/${imported.workId}`);
      expect(await persisted.json()).toMatchObject({ discToc: "0:2250", coverPath: `/api/v1/works/${imported.workId}/cover` });
      sources.set(library.type, imported.nodes.find(node => node.name === library.file)!.sourceTrackId);
      await addRoot(page, server);
      continue;
    }
    const work: Work = await post("/works", {
      contentType: library.type, title: library.title, description: "", credits: [], externalIds: [], tags: [],
    }, 201);
    const base = `/works/${work.workId}`;
    const roots = await page.request.get(`${origin}/api/v1${base}/package-sources`);
    const { items } = await roots.json() as { items: PackageSource[] };
    const { providerInstanceId, roots: [root] } = items[0];
    const preview: PackagePreview = await post(`${base}/package-previews`, {
      providerInstanceId, rootId: root.id, path: library.title, kind: "cd_dump",
    }, 200);
    const imported: WorkPackage = await post(`${base}/packages`, { previewId: preview.previewId }, 200);
    const audio = imported.nodes.find((node) => node.name === library.file);
    expect(audio?.sourceTrackId).toBeTruthy();
    sources.set(library.type, audio!.sourceTrackId);
  }

  const expand = page.getByRole("button", { name: "展开作品库", exact: true });
  if (await expand.isVisible()) await expand.click();
  const nav = page.locator("#work-library-navigation");
  await expect(nav.getByRole("link")).toHaveText(["曲目列表", "CD专辑", "ASMR", "电台"]);
  for (const library of libraries) {
    await nav.getByRole("link", { name: library.name, exact: true }).click();
    const collection = page.getByRole("region", { name: library.name, exact: true });
    await expect(collection.getByRole("link")).toHaveText([library.title]);
    if (library.type === "cd_album") await expect(collection.getByRole("link").locator("img")).toHaveJSProperty("naturalWidth", 2);
  }
  const assertTracks = async (includeCD: boolean) => {
    await nav.getByRole("link", { name: "曲目列表", exact: true }).click();
    await expect(page.locator(".tracks tbody")).toContainText("selected.wav");
    const rows = page.locator(".tracks tbody");
    for (const library of libraries) {
      if (library.type === "cd_album" && includeCD) await expect(rows).toContainText("序曲");
      else await expect(rows).not.toContainText(library.type === "cd_album" ? "序曲" : library.file);
    }
    const response = await page.request.get(`${origin}/api/v1/source-tracks?limit=100`);
    expect(response.status()).toBe(200);
    const { items } = await response.json() as { items: { sourceTrackId: string }[] };
    const ids = items.map((item) => item.sourceTrackId);
    for (const [type, id] of sources) expect(ids.includes(id)).toBe(type === "cd_album" && includeCD);
  };
  await assertTracks(false);
  for (const enabled of [true, false]) {
    await nav.getByRole("link", { name: "CD专辑", exact: true }).click();
    await page.getByRole("link", { name: "音乐光盘", exact: true }).click();
    await page.getByRole("button", { name: "编辑作品资料", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "编辑作品资料", exact: true });
    const option = editor.getByRole("checkbox", { name: "在曲目列表中显示本专辑的曲目" });
    await expect(option).toBeChecked({ checked: !enabled });
    await option.setChecked(enabled);
    await editor.getByRole("button", { name: "保存修改", exact: true }).click();
    await expect(editor).toHaveCount(0);
    await assertTracks(enabled);
  }
});
