import { expect, test, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import type { AlbumDisc } from "../../src/api/album-discs";
import type { Work } from "../../src/api/works";
import { packageFixture, packagePNG } from "../fixtures/work-packages";
import { mockPackages } from "./work-packages-mock";
import { audioFixture } from "../fixtures/audio";

let server: PreviewServer;
let origin: string;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Preview address unavailable");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => { await new Promise<void>(resolve => server?.httpServer.close(() => resolve())); });

const coverImage = `data:image/png;base64,${packagePNG.toString("base64")}`;
const discs: AlbumDisc[] = [
  { number: 1, coverImage, tracks: [{ number: 1, composer: "初夏", title: "黎明", source: "WAV/01.wav" },
    { number: 2, composer: "", title: "整轨片段" }] },
  { number: 2, tracks: [{ number: 1, composer: "秋风", title: "黄昏", source: "WAV/特典/02.wav" }] },
];

async function album(page: Page) {
  const state = await mockPackages(page, "cd_album");
  const work: Work = { workId: "one", title: "日与夜", description: "", contentType: "cd_album", credits: [],
    revision: 3, createdAt: "2026-10-22", updatedAt: "2026-10-22", tags: [], externalIds: [], showInTrackList: false,
    discs, coverPath: "/api/v1/works/one/cover" };
  const writes: Work[] = [];
  await page.route("**/api/v1/works/one/cover", route => route.fulfill({ contentType: "image/png", body: packagePNG }));
  await page.route("**/api/v1/works?**", route => route.fulfill({ json: { items: [{ ...work, discs: undefined }], nextAfter: null } }));
  await page.route("**/api/v1/works/one", route => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (body.expectedRevision !== work.revision)
        return route.fulfill({ status: 409, json: { error: { code: "REVISION_CONFLICT", message: "Work has changed" } } });
      Object.assign(work, body, { revision: work.revision + 1 });
      if (body.discs?.length === 0) delete work.discs;
    }
    return route.fulfill({ json: work });
  });
  await page.route("**/api/v1/works", route => {
    const body = route.request().postDataJSON();
    writes.push(body);
    Object.assign(work, body);
    return route.fulfill({ status: 201, json: work });
  });
  await page.route("**/api/v1/cd-album-draft/inspect", route => route.fulfill({
    json: { title: work.title, credits: [], description: "Disc 1\n01. 黎明", discs },
  }));
  return { state, writes, work };
}

test("a manual album can add and remove discs and tracks without attaching unrelated files", async ({ page }) => {
  const { writes } = await album(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/#/works?contentType=cd_album`);
  await page.getByRole("button", { name: "创建专辑", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "新建专辑" });
  await editor.getByLabel("专辑名", { exact: true }).fill("手工专辑");
  const button = (name: string) => editor.getByRole("button", { name, exact: true });
  for (const title of ["山野", "海岸"]) {
    await button("添加碟片").click();
    await button("添加曲目").click();
    await expect(editor.getByLabel("曲号", { exact: true })).toHaveValue("1");
    await expect(editor.getByLabel("曲名", { exact: true })).toBeFocused();
    await editor.getByLabel("曲名", { exact: true }).fill(title);
  }
  await button("添加碟片").click();
  await button("移除此碟").click();
  await expect(button("Disc 3")).toHaveCount(0);
  await expect(button("Disc 2")).toHaveAttribute("aria-pressed", "true");
  await button("添加曲目").click();
  await editor.getByLabel("曲名", { exact: true }).last().fill("待删除");
  await button("移除曲目 待删除").click();
  const region = editor.getByRole("region", { name: "分碟曲目" });
  expect(await region.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await button("创建专辑").click();
  await expect(editor).toHaveCount(0);
  expect(writes[0].discs).toEqual(["山野", "海岸"].map((title, i) => ({
    number: i + 1, tracks: [{ number: 1, title, composer: "" }],
  })));
  await expect(page.getByRole("button", { name: "播放音轨 山野" })).toBeDisabled();
});

test("editing existing discs keeps surviving bindings and handles conflicting clears", async ({ page }) => {
  const { writes, work } = await album(page);
  await page.goto(`${origin}/#/works/one?contentType=cd_album`);
  const edit = page.getByRole("button", { name: "编辑作品资料", exact: true });
  const editor = page.getByRole("dialog", { name: "编辑作品资料" });
  const click = (name: string) => editor.getByRole("button", { name, exact: true }).click();
  await edit.click();
  await click("移除曲目 整轨片段");
  await click("添加曲目");
  await editor.getByLabel("曲名", { exact: true }).last().fill("间奏");
  await click("Disc 2");
  await click("移除此碟");
  await click("添加碟片");
  await click("添加曲目");
  await editor.getByLabel("曲名", { exact: true }).fill("落日");
  await click("保存修改");
  await expect(editor).toHaveCount(0);
  expect(writes[0]).toMatchObject({ expectedRevision: 3 });
  expect(writes[0].discs).toEqual([
    { ...discs[0], tracks: [discs[0].tracks[0], { number: 2, title: "间奏", composer: "" }] },
    { number: 2, tracks: [{ number: 1, title: "落日", composer: "" }] },
  ]);
  await expect(page.getByRole("button", { name: "播放音轨 间奏" })).toBeDisabled();
  await edit.click();
  await click("清空分碟");
  const confirm = page.getByRole("dialog", { name: "清空分碟" });
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(editor.getByRole("button", { name: "Disc 2" })).toBeVisible();
  await click("清空分碟");
  await confirm.getByRole("button", { name: "确认清空" }).click();
  await expect(editor.getByRole("group", { name: "选择碟片" })).toHaveCount(0);
  work.revision++;
  work.discs = [discs[1]];
  await click("保存修改");
  await expect(editor.getByRole("alert")).toContainText("请刷新最新资料后重新编辑");
  await expect(editor.getByRole("button", { name: "添加碟片" })).toBeDisabled();
  expect(writes[1]).toMatchObject({ expectedRevision: 4, discs: [] });
  await click("刷新最新资料");
  await expect(page.getByRole("button", { name: "播放音轨 黄昏" })).toBeVisible();
  expect(writes).toHaveLength(2);
});

test("manual audio paths validate across discs, link a new track and detach the original", async ({ page }) => {
  const { writes, state } = await album(page);
  state.packages = [packageFixture(1, "cd_dump")];
  state.audio = audioFixture();
  await page.goto(`${origin}/#/works/one?contentType=cd_album`);
  await page.getByRole("button", { name: "编辑作品资料" }).click();
  const editor = page.getByRole("dialog", { name: "编辑作品资料" });
  const save = editor.getByRole("button", { name: "保存修改" });
  await editor.getByRole("button", { name: "Disc 2" }).click();
  await editor.getByRole("button", { name: "添加曲目" }).click();
  await editor.getByLabel("曲名", { exact: true }).last().fill("返场");
  await editor.getByText("绑定音频", { exact: true }).click();
  const path = editor.getByLabel("副本内的相对路径").last();
  await path.fill("../external.wav");
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("第 2 碟第 2 曲的音频路径无效");
  await path.fill("WAV/01.wav");
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("第 2 碟第 2 曲的音频路径已被其他曲目使用");
  expect(writes).toHaveLength(0);
  await editor.getByRole("button", { name: "Disc 1" }).click();
  await editor.getByText("绑定音频 WAV/01.wav").click();
  await editor.getByLabel("副本内的相对路径").first().fill("  ");
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(writes[0].discs![0].tracks[0]).not.toHaveProperty("source");
  expect(writes[0].discs![1].tracks[1]).toMatchObject({ number: 2, title: "返场", source: "WAV/01.wav" });
  await expect(page.getByRole("button", { name: "播放音轨 黎明" })).toBeDisabled();
  await page.getByRole("button", { name: "Disc 2" }).click();
  await page.getByRole("button", { name: "播放音轨 返场" }).click();
  await expect.poll(() => state.play[0]?.sourceTrackId).toBe("track-WAV/01.wav");
});

test("draft tracks retain sources across edits and reset when the directory changes", async ({ page }) => {
  const { state, writes } = await album(page);
  await page.goto(`${origin}/#/works?contentType=cd_album`);
  await page.getByRole("button", { name: "创建专辑", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "新建专辑", exact: true });
  async function inspect() {
    await editor.getByRole("button", { name: "选择目录", exact: true }).click();
    await editor.getByRole("button", { name: "选择当前目录", exact: true }).click();
    await editor.getByRole("button", { name: "自动配置", exact: true }).click();
    await expect(editor.getByRole("button", { name: "Disc 1" })).toBeVisible();
  }
  await editor.getByLabel("专辑内容").fill("手写简介");
  await inspect();
  await editor.getByRole("button", { name: "清除目录", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Disc 1" })).toHaveCount(0);
  await inspect();
  await expect(editor.getByLabel("专辑内容")).toHaveValue("手写简介");
  await editor.getByLabel("曲号", { exact: true }).first().fill("2");
  await editor.getByRole("button", { name: "创建专辑" }).click();
  await expect(editor.getByRole("alert")).toContainText("不同的曲号");
  expect(writes).toHaveLength(0);
  await editor.getByLabel("曲号", { exact: true }).first().fill("1");
  await editor.getByRole("button", { name: "Disc 2" }).click();
  await editor.getByLabel("曲名", { exact: true }).fill("晚霞");
  await editor.getByLabel("作曲", { exact: true }).fill("春雨");
  await editor.getByRole("button", { name: "创建专辑" }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "日与夜" })).toBeVisible();
  expect(writes[0].discs).toEqual([discs[0], { number: 2, tracks: [
    { ...discs[1].tracks[0], title: "晚霞", composer: "春雨" },
  ] }]);
  expect(state.writes).toHaveLength(1);
});

test("editing from a summary loads complete discs and updates only the chosen cover", async ({ page }) => {
  const { writes } = await album(page);
  await page.goto(`${origin}/#/works?contentType=cd_album`);
  await page.getByRole("button", { name: "日与夜 的更多操作" }).click();
  await page.getByRole("menuitem", { name: "编辑作品资料" }).click();
  const editor = page.getByRole("dialog", { name: "编辑作品资料" });
  await expect(editor.getByRole("img", { name: "碟片封面" })).toHaveAttribute("src", coverImage);
  await editor.getByRole("button", { name: "Disc 2" }).click();
  const image = await page.evaluate(() => document.createElement("canvas").toDataURL("image/png").split(",")[1]);
  await editor.getByLabel("碟片封面", { exact: true }).setInputFiles({ name: "disc.png", mimeType: "image/png", buffer: Buffer.from(image, "base64") });
  await expect(editor.getByRole("img", { name: "碟片封面" })).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
  await editor.getByRole("button", { name: "保存修改" }).click();
  await expect(editor).toHaveCount(0);
  expect(writes[0]).toMatchObject({ expectedRevision: 3, discs: [discs[0], { ...discs[1], coverImage: expect.stringMatching(/^data:image\/jpeg/) }] });
});

const cues = [{ startFrames: 0, endFrames: 825 }, { startFrames: 825 }];
const segments = [{ number: 1, tracks: cues.map((cue, i) => ({
  number: i + 1, title: ["片段甲", "片段乙"][i], composer: "", source: "WAV/01.wav", cue,
})) }];

test("CUE ranges can be edited and are cleared when unlinking or changing a file", async ({ page }) => {
  const { writes, work } = await album(page);
  work.discs = segments;
  await page.goto(`${origin}/#/works/one?contentType=cd_album`);
  await page.getByRole("button", { name: "编辑作品资料" }).click();
  const editor = page.getByRole("dialog", { name: "编辑作品资料" });
  const save = editor.getByRole("button", { name: "保存修改" });
  const links = editor.getByText("绑定音频 WAV/01.wav · CUE");
  await links.first().click();
  await links.last().click();
  const start = editor.getByLabel("CUE 起始帧");
  const end = editor.getByLabel("CUE 结束帧");
  await expect(start.first()).toHaveValue("0");
  await expect(end.last()).toHaveValue("");
  await end.first().fill("826");
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("分段重叠");
  await end.last().fill("825");
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("CUE 分段无效");
  expect(writes).toHaveLength(0);
  const paths = editor.getByLabel("副本内的相对路径");
  await paths.first().fill("WAV/other.wav");
  await expect(start.first()).toHaveValue("");
  await expect(end.first()).toBeDisabled();
  await paths.last().fill("");
  await expect(start).toHaveCount(1);
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(writes[0].discs![0].tracks).toEqual([
    { number: 1, title: "片段甲", composer: "", source: "WAV/other.wav" },
    { number: 2, title: "片段乙", composer: "" },
  ]);
});

test("CUE segments keep independent queue positions, selected rows and relative durations", async ({ page }) => {
  const { state, work } = await album(page);
  work.discs = segments;
  state.packages = [packageFixture(1, "cd_dump")];
  state.audio = audioFixture(11);
  state.cueDurationMs = 11000;
  await page.goto(`${origin}/#/works/one?contentType=cd_album`);
  const list = page.getByRole("region", { name: "分碟曲目" });
  await list.getByRole("button", { name: "播放此碟" }).click();
  await expect.poll(() => state.play[0]).toMatchObject({ sourceTrackId: "track-WAV/01.wav", cue: cues[0], cueNext: [cues[1]] });
  await expect(page.getByRole("slider", { name: "曲目进度" })).toHaveAttribute("max", "11000");
  await expect(list.locator("li.current")).toContainText("片段甲");
  await page.getByRole("button", { name: "下一首", exact: true }).click();
  await expect.poll(() => state.play[1]).toMatchObject({ sourceTrackId: "track-WAV/01.wav", cue: cues[1] });
  expect(state.play[1]).not.toHaveProperty("cueNext");
  await expect(list.locator("li.current")).toContainText("片段乙");
  await expect(page.getByRole("slider", { name: "曲目进度" })).toHaveAttribute("max", "11000");
  await expect(page.locator(".time-secondary")).toContainText("0:11");
  await page.getByRole("button", { name: "播放队列", exact: true }).click();
  await expect(page.locator(".queue-row")).toHaveCount(2);
  await page.reload();
  await expect(page.locator(".now-playing strong")).toHaveText("片段乙");
  expect(state.play).toHaveLength(2);
  await page.getByRole("button", { name: "播放", exact: true }).click();
  await expect.poll(() => state.play[2]?.cue).toEqual(cues[1]);
  await page.getByRole("button", { name: "上一首", exact: true }).click();
  await expect.poll(() => state.play[3]?.cue).toEqual(cues[0]);
});

test("disc playback uses the selected copy and format, without guessing missing sources", async ({ page }) => {
  const { state } = await album(page);
  const second = packageFixture(1, "cd_dump");
  second.packageId = "another";
  second.nodes = second.nodes.filter(node => node.kind !== "audio");
  state.packages = [packageFixture(1, "cd_dump"), second];
  state.audio = audioFixture();
  await page.goto(`${origin}/#/works/one?contentType=cd_album`);
  const list = page.getByRole("region", { name: "分碟曲目" });
  await expect(list.locator("img")).toHaveAttribute("src", coverImage);
  await expect(list.getByRole("button", { name: "播放音轨 整轨片段" })).toBeDisabled();
  await list.getByLabel("优先格式").selectOption("MP3");
  await list.getByRole("button", { name: "播放此碟" }).click();
  await expect.poll(() => state.play[0]?.sourceTrackId).toBe("track-MP3/01.mp3");
  await expect.poll(() => page.locator("audio").evaluate((element: HTMLAudioElement) => element.currentTime)).toBeGreaterThan(0.1);
  await list.getByRole("button", { name: "Disc 2" }).click();
  await expect(list.locator("img")).toHaveAttribute("src", "/api/v1/works/one/cover");
  await expect(list.getByLabel("优先格式")).toHaveCount(0);
  await list.getByRole("button", { name: "播放音轨 黄昏" }).click();
  await expect.poll(() => state.play[1]?.sourceTrackId).toBe("track-WAV/特典/02.wav");
  await page.getByLabel("选择本地副本", { exact: true }).selectOption("another");
  await expect(list.getByRole("button", { name: "播放此碟" })).toBeDisabled();
  await page.getByLabel("选择本地副本", { exact: true }).selectOption("package-one");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list.getByRole("button", { name: "播放此碟" })).toBeEnabled();
  expect(await list.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.getByText("浏览副本文件").click();
  await expect(page.getByRole("list", { name: "副本目录" })).toBeVisible();
});
