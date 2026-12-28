import { expect, test, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { routeApi } from "../fixtures/control-mock";
import { playback, track } from "../fixtures/dto";
import { catalogResponse } from "../fixtures/music-catalog";
import { waitPlaying } from "./helpers";
import { instanceIds, neteasePlugin } from "../fixtures/plugins";

let server: PreviewServer;
let origin: string;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Preview address unavailable");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => { await new Promise<void>(resolve => server?.httpServer.close(() => resolve())); });

const accountImage = "/api/v1/comment-avatars/" + "a".repeat(64);
const authorImage = "/api/v1/comment-avatars/" + "b".repeat(64);
const firstId = "7fe223d0-a3bd-5e87-87f8-305dc26d9041";
const secondId = "db019d81-1fbb-528c-a9f7-9c47006844a2";
const sources = [
  { instanceId: firstId, externalId: "42", platform: "netease", pluginId: "musicfs.plugin.source.netease", name: "网易云音乐", availability: "available" },
  { instanceId: secondId, externalId: "24", platform: "another", pluginId: "musicfs.plugin.source.another", name: "另一来源", availability: "available" },
];
const account = { accountId: "99", displayName: "听雨", revision: "login-1", avatarUrl: accountImage };
const hot = { id: "54321098765432109", author: { name: "梅子青", avatarUrl: authorImage },
  content: "喜欢间奏里的钢琴，听起来像雨后屋檐滴下来的水。", timeMs: 1735113010000, likeCount: 1298 };
const latest = { ...hot, id: "12", author: { name: "小舟" }, content: "戴上耳机又发现了一段和声。", likeCount: 0 };
const other = {
  instanceId: instanceIds.qqmusic, platform: "qqmusic", name: "小叶", accountId: "701", accountRevision: "qq-rev",
  availability: "available", plugin: { ...neteasePlugin, id: "musicfs.plugin.source.qqmusic", name: { common: "QQ 音乐" } },
  capabilities: ["search.tracks", "comments.list", "comments.post", "comments.reply"].map(name => ({ name, supported: true, reason: "" })),
};
const otherPath = `/api/v1/online-instances/${other.instanceId}`;

// 用静音 WAV 驱动播放器，所有评论和头像都由本地夹具返回。
function silence() {
  const bytes = 60 * 16000;
  const wav = Buffer.alloc(44 + bytes);
  wav.write("RIFF"); wav.writeUInt32LE(36 + bytes, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(bytes, 40);
  return wav;
}

async function mockComments(page: Page, withOther = false) {
  const posts: unknown[] = [];
  const errors: string[] = [];
  const queried: string[] = [], reads: string[] = [], resolutions: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const wav = silence();
  const portraits = await page.evaluate(() => ["听", "梅"].map((letter, index) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d")!;
    const fill = ctx.createLinearGradient(0, 0, 96, 96);
    fill.addColorStop(0, index ? "#60acae" : "#a693cb");
    fill.addColorStop(1, index ? "#286365" : "#594ca5");
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, 96, 96);
    ctx.font = "bold 44px sans-serif";
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.fillText(letter, 48, 64);
    return canvas.toDataURL().split(",")[1];
  }));
  await routeApi(page, async route => {
    const req = route.request();
    const { pathname: path, searchParams } = new URL(req.url());
    if (path.endsWith("/stream")) return route.fulfill({ contentType: "audio/wav", body: wav });
    if (path.includes("/comment-avatars/")) return route.fulfill({ contentType: "image/png",
      body: Buffer.from(portraits[path === accountImage ? 0 : 1], "base64") });
    if (req.method() === "DELETE") return route.fulfill({ status: 204 });
    let json: unknown = { items: [], nextCursor: null, nextAfter: null, libraryRevision: "1" };
    if (path.endsWith("/health/ready")) json = { product: "MusicFS", ready: true, apiVersion: "1", instanceId: "comment-test" };
    if (path.endsWith("/auth/status")) json = { authenticated: true };
    if (path.endsWith("/online-instances")) json = { items: withOther ? [other] : [] };
    if (path.endsWith("/resolve") || (path.includes("/library/") && !path.endsWith("/recently-played") && req.method() !== "GET")) resolutions.push(path);
    if (path === otherPath + "/search") {
      queried.push(searchParams.get("q") || "");
      json = { nextCursor: null, truncated: false, tracks: [
        { externalId: "songA", title: "雨后的车站", artists: ["小楼"], album: "雨", durationMs: 120000 },
        { externalId: "songB", title: "雨后的车站 (Live)", artists: ["白云"], album: "夏日音乐会", durationMs: 145000 },
      ] };
    }
    if (path.endsWith("/library/favorites")) json = { items: [], nextCursor: null, revision: "1" };
    if (path.endsWith("/matching/revision")) json = { revision: 0 };
    if (path.includes("/library/tracks")) json = catalogResponse(path, [{ ...track, title: "雨后的车站", artists: ["小楼"], durationMs: 60000 }]);
    if (path.endsWith("/playback/sessions") && req.method() === "POST") json = playback();
    if (path.endsWith("/source-tracks/track-1/comment-sources")) json = { items: withOther ? sources.slice(0, 1) : sources };
    if (path.endsWith("/comments")) {
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        posts.push({ path, body });
        if (body.content === "保留草稿") return route.fulfill({ status: 503, json: { error: { code: "RISK_CONTROL", message: "Rejected" } } });
        return route.fulfill({ json: { id: "45" } });
      }
      if (path.startsWith(otherPath + "/")) {
        reads.push(path);
        return route.fulfill({ json: { items: [{ ...latest, content: "现场版的和声真好听。" }], total: 1,
          account: { ...account, accountId: other.accountId, revision: other.accountRevision, displayName: other.name },
          canPost: true, canReply: true } });
      }
      const more = searchParams.get("cursor") === "next";
      const recent = searchParams.get("sort") === "latest";
      json = path.includes(secondId) ? { items: [{ ...latest, content: "另一个评论区" }], total: 1, canPost: false, canReply: false }
        : { items: recent ? [latest] : more ? [{ ...latest, replyTo: { id: hot.id, name: hot.author.name, content: hot.content } }] : [hot],
          nextCursor: recent || more ? undefined : "next", total: 2, canPost: true, canReply: true, account };
    }
    return route.fulfill({ json });
  });
  return { posts, errors, queried, reads, resolutions };
}

async function openComments(page: Page, withOther = false) {
  const mock = await mockComments(page, withOther);
  await page.goto(origin + "/#/library");
  await page.getByRole("button", { name: "播放 雨后的车站", exact: true }).click();
  await waitPlaying(page);
  await page.getByRole("button", { name: "评论", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "评论", exact: true });
  await expect(panel.getByText(hot.content)).toBeVisible();
  return { panel, ...mock };
}

test("comments follow plugin identity, pagination and account-bound replies", async ({ page }, info) => {
  const { panel, posts, errors } = await openComments(page);
  await expect(panel.getByRole("button", { name: "搜索其他版本" })).toHaveCount(0);
  const select = panel.getByRole("combobox", { name: "评论来源" });
  const editor = panel.getByRole("textbox", { name: "写评论" });
  const send = panel.getByRole("button", { name: "发送", exact: true });
  await expect(panel.getByRole("img", { name: account.displayName })).toHaveAttribute("src", accountImage);
  await expect(panel.locator(".comment-list img")).toHaveAttribute("src", authorImage);
  await panel.getByRole("button", { name: "加载更多" }).click();
  await expect(panel.locator("blockquote")).toContainText(hot.content);
  await panel.getByRole("button", { name: "回复", exact: true }).first().click();
  await editor.fill("我也喜欢这一段。");
  await panel.screenshot({ path: info.outputPath("reply.png") });
  await panel.getByRole("button", { name: "取消回复" }).click();
  await select.selectOption(secondId + ":24");
  await expect(panel.getByText("另一个评论区")).toBeVisible();
  await expect(editor).toHaveCount(0);
  await expect(panel.locator("blockquote")).toHaveCount(0);
  await select.selectOption(firstId + ":42");
  await expect(editor).toHaveValue("");
  await panel.getByRole("button", { name: "回复", exact: true }).click();
  await editor.fill("同感！");
  await send.click();
  await expect(panel.getByRole("button", { name: "最新", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByText(latest.content)).toBeVisible();
  await expect(editor).toHaveValue("");
  await panel.getByRole("button", { name: "热门", exact: true }).click();
  await expect(panel.getByText(hot.content)).toBeVisible();
  await editor.fill("雨后听很合适。");
  await send.click();
  await expect(editor).toHaveValue("");
  const path = `/api/v1/online-instances/${firstId}/tracks/42/comments`;
  const identity = { accountId: account.accountId, accountRevision: account.revision };
  expect(posts).toEqual([{ path, body: { ...identity, content: "同感！", replyTo: hot.id } },
    { path, body: { ...identity, content: "雨后听很合适。" } }]);
  expect(errors).toEqual([]);
});

test("explicit version search changes only the thread and clears the previous reply", async ({ page }, info) => {
  const { panel, posts, errors, queried, reads, resolutions } = await openComments(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  const search = panel.getByRole("button", { name: "搜索其他版本" });
  const input = panel.getByRole("textbox", { name: "写评论" });
  await panel.getByRole("button", { name: "回复", exact: true }).click();
  await input.fill("原曲草稿");
  await search.click();
  await expect(panel.getByRole("textbox", { name: "搜索关键词" })).toHaveValue("雨后的车站");
  await expect(panel.getByRole("combobox")).toHaveCount(0);
  await panel.getByRole("button", { name: "返回评论" }).click();
  await expect(input).toHaveValue("原曲草稿");
  await search.click();
  expect(queried).toEqual([]);
  await panel.getByRole("button", { name: "搜索", exact: true }).click();
  const result = panel.getByRole("button", { name: /白云.*夏日音乐会/ });
  await expect(result).toBeVisible();
  expect(queried).toEqual(["雨后的车站"]);
  expect(reads).toEqual([]);
  await panel.screenshot({ path: info.outputPath("choose-version.png") });
  await result.click();
  await expect(panel.getByText("雨后的车站 (Live) · 白云")).toBeVisible();
  await expect(panel.getByText("现场版的和声真好听。")).toBeVisible();
  await expect(panel.getByRole("button", { name: "取消回复" })).toHaveCount(0);
  await expect(input).toHaveValue("");
  await expect(panel.getByText("以 小叶 发布")).toBeVisible();
  await expect(page.locator(".now-playing strong")).toHaveText("雨后的车站");
  const select = panel.getByRole("combobox", { name: "评论来源" });
  await expect(select).toHaveValue(other.instanceId + ":songB");
  await panel.screenshot({ path: info.outputPath("other-version.png") });
  const path = otherPath + "/tracks/songB/comments";
  expect(reads).toEqual([path]);
  await input.fill("现场好听");
  await panel.getByRole("button", { name: "发送", exact: true }).click();
  await expect(input).toHaveValue("");
  expect(posts).toEqual([{ path, body: { accountId: other.accountId, accountRevision: other.accountRevision, content: "现场好听" } }]);
  await select.selectOption(firstId + ":42");
  await expect(panel.getByText(hot.content)).toBeVisible();
  expect(resolutions).toEqual([]);
  expect(errors).toEqual([]);
});

test("a non-playable online search result has a direct comment button and no playback controls", async ({ page }, info) => {
  const { queried, reads, resolutions, errors } = await mockComments(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + "/#/search?source=" + other.instanceId + "&q=雨");
  const row = page.getByRole("row").filter({ hasText: "白云" });
  const comments = row.getByRole("button", { name: "查看评论", exact: true });
  await expect(comments).toBeInViewport();
  expect(await comments.evaluate(element => element.getBoundingClientRect().width <= element.closest("td")!.clientWidth)).toBe(true);
  expect(await row.locator(".online-track-title > span:last-child").evaluate(title => title.clientWidth)).toBeGreaterThan(50);
  await expect(row.getByRole("button")).toHaveCount(1);
  await expect(row.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "播放结果" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("direct-comments.png") });
  await comments.click();
  const panel = page.getByRole("dialog", { name: "评论", exact: true });
  await expect(panel.getByText("现场版的和声真好听。")).toBeVisible();
  await expect(panel.getByRole("button", { name: "搜索其他版本" })).toHaveCount(0);
  await expect(panel.getByText("QQ 音乐 · 小叶")).toBeVisible();
  expect(queried).toEqual(["雨"]);
  expect(reads).toEqual([otherPath + "/tracks/songB/comments"]);
  expect(resolutions).toEqual([]);
  expect(errors).toEqual([]);
});

test("comment editor preserves rejected drafts and prevents invalid submissions", async ({ page }, info) => {
  const { panel, posts, errors } = await openComments(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const editor = panel.getByRole("textbox");
  const send = panel.getByRole("button", { name: "发送", exact: true });
  await expect(send).toBeDisabled();
  await editor.fill("🌙".repeat(141));
  await expect(send).toBeDisabled();
  await editor.fill("保留草稿");
  await expect(send).toBeInViewport();
  await send.click();
  await expect(panel.getByText(/平台暂时限制/)).toBeVisible();
  await expect(editor).toHaveValue("保留草稿");
  await page.screenshot({ path: info.outputPath("compact.png") });
  expect(posts).toHaveLength(1);
  expect(errors).toEqual([]);
});
