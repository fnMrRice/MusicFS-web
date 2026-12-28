import { expect, test, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { audioFixture } from "../fixtures/audio";
import { routeApi } from "../fixtures/control-mock";
import { deferred, playback, track as sourceTrack } from "../fixtures/dto";
import { instanceIds, neteasePlugin } from "../fixtures/plugins";
import { seekTo, waitPlaying } from "./helpers";
import { catalogResponse } from "../fixtures/music-catalog";

let server: PreviewServer;
let origin: string;
let serveSlowAudio: ((req: IncomingMessage, res: ServerResponse) => void) | undefined;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 }, plugins: [{
    name: "slow-audio-fixture",
    configurePreviewServer(preview) {
      preview.middlewares.use((req, res, next) => {
        if (serveSlowAudio && req.url?.endsWith("/stream")) serveSlowAudio(req, res);
        else next();
      });
    },
  }] });
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Preview address unavailable");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => { await new Promise<void>(resolve => server?.httpServer.close(() => resolve())); });

async function openPlaylist(page: Page, comments = false) {
  const source = instanceIds.netease;
  const base = `/api/v1/online-instances/${source}`;
  const path = base + "/playlists/mix";
  const artwork = "https://p1.music.126.net/";
  const playlist = { externalId: "mix", title: "午后歌单", sourceUrl: "", trackCount: 4, coverUrl: artwork + "mix.svg" };
  const songs = [
    { externalId: "101", title: "山色", coverUrl: artwork + "mountain.svg" },
    { externalId: "102", title: "海潮", coverUrl: artwork + "ocean.svg" },
    { externalId: "103", title: "留白", coverUrl: null },
    { externalId: "104", title: "远行", coverUrl: artwork + "missing.svg" },
  ].map(song => ({ ...song, artists: ["试音乐队"], album: "", sourceUrl: "", durationMs: 30_000 }));
  const entries = songs.map((song, position) => ({ position, externalTrackId: song.externalId }));
  const sourceRows = songs.map(song => ({ ...sourceTrack, sourceTrackId: "source-" + song.externalId,
    providerInstanceId: source, assetId: "asset-" + song.externalId, displayName: song.title, title: song.title,
    artists: song.artists, container: null, codec: null,
    onlineCoverPath: song.coverUrl ? `/api/v1/source-tracks/source-${song.externalId}/online-artwork` : null }));
  const palette = new Map([["mix.svg", "#a46b44"], ["mountain.svg", "#3f7454"], ["ocean.svg", "#4779a3"]]);
  const coverRequests: string[] = [];
  await page.route(artwork + "**", route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    coverRequests.push(name);
    const color = palette.get(name);
    if (!color) return route.fulfill({ status: 404 });
    const body = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/><circle cx="45" cy="19" r="9" fill="#eedcae"/><path d="M0 59L24 23L46 52L54 41L64 54V64H0Z" fill="#233c47"/></svg>`;
    return route.fulfill({ contentType: "image/svg+xml", body });
  });
  const resolutions: string[] = [], starts: string[] = [], playlistWrites: string[] = [];
  const sound = audioFixture();
  await routeApi(page, route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    let json: unknown = { items: [], nextAfter: null };
    if (pathname.endsWith("/library/favorites")) json = { items: [], nextCursor: null, revision: "1" };
    if (pathname.endsWith("/health/ready")) json = { product: "MusicFS", ready: true, apiVersion: "1", instanceId: "fixture" };
    if (pathname.endsWith("/auth/status")) json = { authenticated: true };
    if (pathname.endsWith("/online-instances")) json = { items: [{
      instanceId: source, name: "Listener", accountId: "account", accountRevision: "1", platform: "netease",
      plugin: neteasePlugin, availability: "available", capabilities: [{ name: "stream.resolve", supported: true, reason: "" },
        { name: "comments.list", supported: comments, reason: "" }],
    }] };
    if (pathname.endsWith("/account")) json = { state: "signedIn", accountId: "account" };
    if (pathname === path) json = { playlist, entries, complete: true, observedAt: "2026-11-23T00:00:00Z" };
    if (pathname === path + "/tracks") json = { playlist, complete: true, nextCursor: null,
      downloadVersionsByTrack: { "101": [{ versionId: "saved", quality: "lossless", mime: "audio/flac",
        codec: "flac", container: "flac", sizeBytes: 4000, bitrateBps: 1000500, downloadedAt: "2026-11-23T00:00:00Z",
        sampleRateHz: 44100, channels: 2, bitDepth: 16, formatMeasured: true }] },
      items: songs.map((track, position) => ({ track, position, externalId: track.externalId, errorCode: null,
        ...(position === 0 ? { addedFrom: { kind: "search", query: "传统音乐", providerInstanceId: source } } : {}) })) };
    if (request.method() !== "GET" && pathname.includes("playlist")) playlistWrites.push(pathname);
    if (pathname.startsWith(base + "/tracks/") && pathname.endsWith("/resolve")) {
      const id = pathname.split("/").at(-2);
      const song = songs.find(song => song.externalId === id)!;
      resolutions.push(song.externalId);
      json = sourceRows.find(item => item.sourceTrackId === "source-" + id);
    }
    if (pathname.includes("/library/sources/") || pathname.includes("/library/tracks/")) json = catalogResponse(pathname, sourceRows);
    if (pathname.endsWith("/online-artwork")) return route.fulfill({ contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><rect width="30" height="30" fill="#4779a3"/></svg>' });
    if (pathname.endsWith("/playback/sessions") && request.method() === "POST") {
      const { sourceTrackId } = request.postDataJSON();
      expect(request.postDataJSON()).toMatchObject({ trackId: sourceTrackId });
      expect(request.postDataJSON()).not.toHaveProperty("playbackOrigin");
      expect(request.postDataJSON()).not.toHaveProperty("addedFrom");
      expect(request.postDataJSON().forcedSourceTrackId).toBeUndefined();
      starts.push(sourceTrackId);
      const sessionId = "session-" + starts.length, attemptId = "attempt-" + starts.length;
      json = { ...playback(attemptId), outputProfilePending: true, deliveryMode: "proxy", sessionId, sourceTrackId, assetId: sourceTrackId.replace("source-", "asset-"),
        seekableRange: { startMs: 0, endMs: serveSlowAudio ? 180_000 : 30_000, growing: true },
        streamUrl: `/api/v1/playback/sessions/${sessionId}/attempts/${attemptId}/stream` };
    }
    if (pathname.endsWith("/output-profile")) json = { ...playback().outputProfile, sampleRate: 16000, bitrateBps: 256000, channels: 1 };
    if (pathname.endsWith("/stream")) {
      if (serveSlowAudio) return route.continue();
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range ?? "");
      const headers = { "Accept-Ranges": "bytes" };
      if (!range) return route.fulfill({ contentType: "audio/wav", headers, body: sound });
      const start = Number(range[1]), end = range[2] ? Number(range[2]) : sound.length - 1;
      return route.fulfill({ status: 206, contentType: "audio/wav",
        headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${sound.length}` }, body: sound.subarray(start, end + 1) });
    }
    if (request.method() === "DELETE") return route.fulfill({ status: 204 });
    return route.fulfill({ json });
  });

  await page.goto(`${origin}/#/discover/${source}/mix`);
  const row = (title: string) => page.getByRole("row").filter({ has: page.getByRole("button", { name: "播放 " + title, exact: true }) });
  await expect(page.getByRole("heading", { name: playlist.title })).toBeVisible();
  return { row, songs, coverRequests, starts, resolutions, playlistWrites };
}

test("an unindexed online song opens comments without resolving playback and rejects stale submissions", async ({ page }) => {
  const { row, resolutions, starts, playlistWrites } = await openPlaylist(page, true);
  const path = `/api/v1/online-instances/${instanceIds.netease}/tracks/102/comments`;
  let reads = 0;
  const posts: unknown[] = [];
  await page.route("**/tracks/102/comments**", route => {
    const request = route.request();
    expect(new URL(request.url()).pathname).toBe(path);
    if (request.method() === "POST") {
      posts.push(request.postDataJSON());
      return route.fulfill({ status: 503, json: { error: { code: "TEMPORARY_FAILURE" } } });
    }
    reads++;
    if (reads === 2) return route.fulfill({ status: 503, json: { error: { code: "TEMPORARY_FAILURE" } } });
    return route.fulfill({ json: { items: [], total: 0, canPost: true, canReply: false,
      account: { accountId: "account", displayName: "Listener", revision: String(reads) } } });
  });
  await row("海潮").getByRole("button", { name: "海潮 的更多操作" }).click();
  await page.getByRole("menuitem", { name: "查看评论" }).click();
  const panel = page.getByRole("dialog", { name: "评论", exact: true });
  await expect(panel.getByText("海潮 · 试音乐队")).toBeVisible();
  const editor = panel.getByRole("textbox", { name: "写评论" });
  const send = panel.getByRole("button", { name: "发送", exact: true });
  await editor.fill("潮声");
  await send.click();
  await expect(panel.getByText("发送结果未知，请先查看最新评论。")).toBeVisible();
  await expect(send).toBeDisabled();
  await panel.getByRole("button", { name: "最新", exact: true }).click();
  await expect(panel.getByRole("button", { name: "重试" })).toBeVisible();
  await expect(editor).toHaveValue("潮声");
  await expect(send).toBeDisabled();
  await panel.getByRole("button", { name: "重试" }).click();
  await expect(editor).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  expect(posts).toEqual([{ accountId: "account", accountRevision: "1", content: "潮声" }]);
  expect([resolutions, starts, playlistWrites]).toEqual([[], [], []]);
});

test("a forward seek waits for a slow download and resumes on the original audio element", async ({ page }) => {
  const sound = audioFixture(180), available = 44 + 40 * 32_000;
  const complete = deferred<void>();
  let requestedFutureRange = false;
  serveSlowAudio = (req, res) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    const start = Number(range?.[1] ?? 0), end = range?.[2] ? Number(range[2]) : sound.length - 1;
    res.writeHead(range ? 206 : 200, { "Accept-Ranges": "bytes", "Content-Type": "audio/wav", "Content-Length": end - start + 1,
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${sound.length}` } : {}) });
    const split = Math.max(start, Math.min(available, end + 1));
    if (start >= available) requestedFutureRange = true;
    res.write(sound.subarray(start, split));
    if (split === end + 1) res.end();
    else void complete.promise.then(() => { if (!res.destroyed) res.end(sound.subarray(split, end + 1)); });
  };
  try {
    const { row, starts } = await openPlaylist(page);
    await row("海潮").getByRole("button", { name: "播放 海潮", exact: true }).click();
    await waitPlaying(page);
    const audio = await page.locator("audio").elementHandle();
    await seekTo(page, 150);
    await expect(page.getByRole("alert")).toHaveText("正在下载目标位置的音频…");
    // 保持真实媒体请求挂起，越过常规缓冲的十秒恢复阈值。
    await new Promise(resolve => setTimeout(resolve, 11_000));
    expect(requestedFutureRange).toBe(true);
    expect(await audio!.evaluate(element => element.isConnected)).toBe(true);
    complete.resolve();
    await expect.poll(() => audio!.evaluate((element: HTMLAudioElement) => element.currentTime)).toBeGreaterThan(150.1);
    await expect(page.getByText("正在下载目标位置的音频…")).toHaveCount(0);
    expect(starts).toEqual(["source-102"]);
  } finally {
    complete.resolve();
    serveSlowAudio = undefined;
  }
});

async function holdNextResolve(page: Page, externalId: string) {
  const received = deferred<void>(), resume = deferred<void>(), released = deferred<void>();
  await page.route(`**/tracks/${externalId}/resolve`, async route => {
    received.resolve();
    await resume.promise;
    try { await route.fallback(); } finally { released.resolve(); }
  }, { times: 1 });
  return { received: received.promise, release: () => resume.resolve(), released: released.promise };
}

test("restored queue rows link back to the online playlist and expose independent actions on hover", async ({ page }, info) => {
  const { row, starts } = await openPlaylist(page);
  await row("海潮").getByRole("button", { name: "将 海潮 加入队列", exact: true }).click();
  const toggle = page.getByRole("button", { name: "播放队列", exact: true });
  const entry = page.locator(".queue-list li").filter({ has: page.getByRole("button", { name: "海潮", exact: true }) });
  await toggle.click();
  await expect(entry).toBeVisible();
  // 在另一个页面恢复队列，从队列重播仍应带上原网易云歌单。
  await page.goto(`${origin}/#/library`);
  await page.reload();
  await toggle.click();
  await entry.locator(".queue-play").click();
  await waitPlaying(page);
  expect(starts).toEqual(["source-102"]);
  await entry.hover();
  const from = entry.getByRole("link", { name: /来自.*午后歌单/ });
  await expect(from).toBeVisible();
  await expect(entry.getByRole("button", { name: /收藏/ })).toBeEnabled();
  await expect(entry.getByRole("button", { name: /歌单/ })).toBeEnabled();
  const more = entry.getByRole("button", { name: /更多/ });
  await more.click();
  await expect(page.getByRole("menuitem", { name: /下一首/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "播放队列", exact: true }).screenshot({ path: info.outputPath("queue-actions.png") });
  await from.click();
  await expect(page.getByRole("heading", { name: "午后歌单", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/discover\/[^/]+\/mix$/);
  expect(starts).toEqual(["source-102"]);
});

test("online playlist rows show their own artwork and play the chosen track without importing", async ({ page }, testInfo) => {
  const { row, songs, coverRequests, starts, resolutions, playlistWrites } = await openPlaylist(page);
  const addedFrom = row("山色").getByRole("link", { name: "来自 搜索「传统音乐」", exact: true });
  await expect(addedFrom).toBeVisible();
  const sourcePage = new URL((await addedFrom.getAttribute("href"))!.slice(1), origin);
  expect(sourcePage.pathname).toBe("/search");
  expect(sourcePage.searchParams.get("q")).toBe("传统音乐");
  expect(sourcePage.searchParams.get("source")).toBe(instanceIds.netease);
  await expect(row("海潮").locator(".playlist-entry-origin")).toHaveCount(0);
  await expect(row("山色").locator(".online-download-format")).toHaveText("已下载 · 无损 · FLAC · 44.1 kHz · 1000.5 kbps · 2 声道 · 16 bit");
  await expect(row("海潮").locator(".online-download-format")).toHaveCount(0);
  for (const song of songs.slice(0, 2)) {
    const image = row(song.title).locator(".cover img");
    await expect(image).toHaveAttribute("src", song.coverUrl!);
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(64);
  }
  for (const song of songs.slice(2)) {
    await expect(row(song.title).locator(".cover svg")).toBeVisible();
    await expect(row(song.title).locator(".cover img")).toHaveCount(0);
  }
  expect(coverRequests).toContain("missing.svg");
  const screenshot = testInfo.outputPath("playlist-detail.png");
  await page.screenshot({ path: screenshot });
  await testInfo.attach("online-playlist-detail", { path: screenshot, contentType: "image/png" });

  await row("留白").getByRole("button", { name: "将 留白 加入队列", exact: true }).click();
  const queueToggle = page.getByRole("button", { name: "播放队列", exact: true });
  const queue = page.getByRole("dialog", { name: "播放队列", exact: true });
  const queued = queue.locator(".queue-play");
  await queueToggle.click();
  await expect(queued).toHaveText(["留白"]);
  expect(starts).toEqual([]);
  await queueToggle.click();
  await row("海潮").getByRole("button", { name: "播放 海潮", exact: true }).click();
  await waitPlaying(page);
  expect(resolutions).toEqual(["103", "102"]);
  expect(starts).toEqual(["source-102"]);
  const proxyCover = "/api/v1/source-tracks/source-102/online-artwork";
  await expect(page.locator(".now-playing .cover img")).toHaveAttribute("src", proxyCover);
  await expect(page.locator(".player-status")).toHaveText("WAV → PCM · 16 kHz · 256 kbps · 1 声道");
  await seekTo(page, 15);
  await expect.poll(() => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThanOrEqual(15);
  await queueToggle.click();
  await expect(queued).toHaveText(["留白", "海潮"]);
  await expect(queue.getByRole("button", { name: "海潮", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(queue.getByRole("button", { name: "海潮", exact: true }).locator("img")).toHaveAttribute("src", proxyCover);
  await queueToggle.click();

  await page.getByRole("button", { name: "播放全部", exact: true }).click();
  await expect.poll(() => starts).toEqual(["source-102", "source-101"]);
  await waitPlaying(page);
  await queueToggle.click();
  await expect(queued).toHaveText(songs.map(song => song.title));
  await expect(queued.first()).toHaveAttribute("aria-current", "true");
  await queue.getByRole("listitem").nth(1).hover();
  await queue.screenshot({ path: testInfo.outputPath("playlist-queue.png") });
  expect(playlistWrites).toEqual([]);
});

test("a visible online source cover retries once after temporary pressure and keeps a placeholder on permanent failure", async ({ page }) => {
  const { row } = await openPlaylist(page);
  const attempts: Record<string, number> = {};
  await page.route("**/source-tracks/*/online-artwork", route => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2)!;
    attempts[id] = (attempts[id] || 0) + 1;
    if (id === "source-101") return route.fulfill({ status: 404 });
    if (attempts[id] === 1) return route.fulfill({ status: 429 });
    return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lVQAAAAASUVORK5CYII=", "base64") });
  });
  await page.clock.install();
  const cover = page.locator(".now-playing .cover");
  for (const [id, name] of [["source-102", "海潮"], ["source-101", "山色"]]) {
    await row(name).getByRole("button", { name: "播放 " + name, exact: true }).click();
    await expect.poll(() => attempts[id]).toBe(1);
    await expect(cover.locator("svg")).toBeVisible();
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await page.clock.fastForward(16_000);
    await expect.poll(() => attempts[id]).toBe(2);
    if (id === "source-102") await expect(cover.locator("img")).toBeVisible();
    else await expect(cover.locator("svg")).toBeVisible();
    await page.clock.fastForward(20_000);
    expect(attempts[id]).toBe(2);
  }
});

test("play all supersedes a pending row even when the row resolves after playback starts", async ({ page }) => {
  const { starts, songs } = await openPlaylist(page);
  const stale = await holdNextResolve(page, "102");
  const second = page.getByRole("button", { name: "播放 海潮", exact: true });
  try {
    await second.click();
    await stale.received;
    await page.getByRole("button", { name: "播放全部", exact: true }).click();
    await waitPlaying(page);
    expect(starts).toEqual(["source-101"]);
    stale.release();
    await stale.released;
    await expect(second).toBeEnabled();
    await page.getByRole("button", { name: "播放队列", exact: true }).click();
    const queue = page.getByRole("dialog", { name: "播放队列", exact: true });
    await expect(queue.locator(".queue-play")).toHaveText(songs.map(song => song.title));
    await expect(queue.getByRole("button", { name: "山色", exact: true })).toHaveAttribute("aria-current", "true");
    expect(starts).toEqual(["source-101"]);
  } finally {
    stale.release();
  }
});

test("a row supersedes a pending playlist before either track resolves", async ({ page }) => {
  const { starts } = await openPlaylist(page);
  const first = await holdNextResolve(page, "101");
  const second = await holdNextResolve(page, "102");
  const playAll = page.getByRole("button", { name: "播放全部", exact: true });
  try {
    await playAll.click();
    await first.received;
    await page.getByRole("button", { name: "播放 海潮", exact: true }).click();
    await second.received;
    first.release();
    await first.released;
    await expect(playAll).toBeEnabled();
    expect(starts).toEqual([]);
    second.release();
    await waitPlaying(page);
    await page.getByRole("button", { name: "播放队列", exact: true }).click();
    const queue = page.getByRole("dialog", { name: "播放队列", exact: true });
    await expect(queue.locator(".queue-play")).toHaveText(["海潮"]);
    await expect(queue.getByRole("button", { name: "海潮", exact: true })).toHaveAttribute("aria-current", "true");
    expect(starts).toEqual(["source-102"]);
  } finally {
    first.release();
    second.release();
  }
});
