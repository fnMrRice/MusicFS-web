import { expect, test } from "@playwright/test";
import { startDirectoryServer, type DirectoryTestServer } from "./directory-server";
import { login, waitPlaying } from "./helpers";
import { duplicateFixture } from "./duplicates-fixture";
import { waitControlResponse } from "../fixtures/control-probe";
import type { MusicTrack } from "../../src/api/music-catalog";

let server: DirectoryTestServer | undefined;
test.afterEach(async () => { await server?.stop(); server = undefined; });

test("a track without sources persists in artist, favorites and playlist views", async ({ page }) => {
  test.setTimeout(180_000);
  server = await startDirectoryServer();
  await login(page, server);
  const title = "未收录的演示曲", artist = "测试歌手";
  await page.getByRole("button", { name: "新建曲目", exact: true }).click();
  const form = page.getByRole("dialog", { name: "新建曲目" });
  await form.getByLabel("曲名", { exact: true }).fill(title);
  await form.getByLabel("歌手（每行一个，可选）").fill(artist);
  const [created] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/library/tracks") && r.request().method() === "POST"),
    form.getByRole("button", { name: "保存", exact: true }).click(),
  ]);
  expect(created.status(), await created.text()).toBe(201);
  const { trackId } = await created.json();
  await expect(form).toHaveCount(0);
  const row = page.locator(".tracks tbody tr").filter({ hasText: title });
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "歌手", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(artist) }).click();
  await expect(row).toHaveClass(/source-missing/);
  await expect(row.getByRole("button", { name: `播放 ${title}`, exact: true })).toBeDisabled();
  await expect(page.getByRole("columnheader", { name: "来源", exact: true })).toHaveCount(0);
  expect(await row.locator(".track-play").evaluate((element) => getComputedStyle(element).color))
    .toBe(await row.evaluate((element) => getComputedStyle(element).color));
  await expect(page.getByRole("button", { name: "播放全部", exact: true })).toBeDisabled();
  await row.getByRole("button", { name: `收藏 ${title}`, exact: true }).click();
  await expect(row.getByRole("button", { name: `取消收藏 ${title}`, exact: true })).toHaveAttribute("aria-pressed", "true");
  await row.getByRole("button", { name: `${title} 的更多操作`, exact: true }).click();
  await page.getByRole("menuitem", { name: "添加到歌单", exact: true }).click();
  const add = page.getByRole("dialog", { name: "添加到歌单" });
  await expect(add.getByRole("option", { name: "跟随曲目默认来源" })).toHaveCount(0);
  await add.getByLabel("歌单名称").fill("待补音频");
  const [saved] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/playlists") && r.request().method() === "POST"),
    add.getByRole("button", { name: "保存", exact: true }).click(),
  ]);
  expect(saved.ok(), await saved.text()).toBe(true);
  const playlist = await saved.json();
  expect(playlist.bindings[0].entries[0].source.trackId).toBe(trackId);
  expect(playlist.bindings[0].entries[0].source.forcedSourceTrackId ?? null).toBeNull();
  expect(playlist.bindings[0].entries[0].addedFrom).toMatchObject({ kind: "artist", name: artist });
  await page.goto(`${server.origin}/#/playlists/${playlist.playlistId}`);
  await page.getByRole("button", { name: "更新歌单快照" }).click();
  await expect(row.getByRole("link", { name: artist, exact: true })).toHaveAttribute("href", /categoryId=/);
  await expect(row.getByRole("link", { name: `来自 ${artist}`, exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: `播放 ${title}` })).toBeDisabled();
  await page.goto(`${server.origin}/#/favorites`);
  await page.reload();
  await expect(page.getByRole("columnheader", { name: "来源", exact: true })).toBeVisible();
  await expect(row).toContainText("暂无来源");
  await expect(row.getByRole("link", { name: artist, exact: true })).toHaveAttribute("href", /categoryId=/);
  await page.goto(`${server.origin}/#/library`);
  await page.getByRole("button", { name: "歌手", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(artist) }).click();
  await expect(row).toContainText(title);
});

test("playlist entries follow the latest default while source queue entries stay fixed", async ({ page }) => {
  test.setTimeout(180_000);
  const fixture = await duplicateFixture(page);
  server = fixture.server;
  await page.reload();
  for (const file of ["selected.wav", "second-selected.wav"]) {
    await page.getByRole("checkbox", { name: `选择 ${file}`, exact: true }).check();
  }
  await page.getByRole("button", { name: "合并歌曲", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "确认合并", exact: true }).click();
  const expand = page.getByRole("button", { name: /^展开 .* 的来源版本$/ }).filter({ hasText: "2 个来源版本" });
  await expect(expand).toHaveCount(1);
  const catalog = await (await page.request.get(`${server.origin}/api/v1/library/tracks`)).json();
  const music: MusicTrack = catalog.items.find((item: MusicTrack) => item.selectedSource?.versions?.length === 2);
  const current = music.selectedSource!, other = current.versions!.find((item) => item.sourceTrackId !== current.sourceTrackId)!;
  const row = page.locator(".tracks tbody tr").filter({ has: expand });
  await row.getByRole("button", { name: /的更多操作$/ }).click();
  await page.getByRole("menuitem", { name: "添加到歌单", exact: true }).click();
  const add = page.getByRole("dialog", { name: "添加到歌单" });
  await add.getByLabel("歌单名称").fill("双版本歌单");
  await expect(add.getByRole("combobox", { name: /的歌单播放来源$/ })).toHaveCount(0);
  const [saved] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/playlists") && r.request().method() === "POST"),
    add.getByRole("button", { name: "保存", exact: true }).click(),
  ]);
  expect(saved.ok(), await saved.text()).toBe(true);
  const playlist = await saved.json();
  const entry = playlist.bindings[0].entries[0];
  expect(entry.source.trackId).toBe(music.trackId);
  expect(entry.source.forcedSourceTrackId).toBeUndefined();
  expect(entry.addedFrom).toEqual({ kind: "library" });
  await page.goto(`${server.origin}/#/playlists/${playlist.playlistId}`);
  await page.getByRole("button", { name: "更新歌单快照" }).click();
  const play = page.locator(".tracks .track-play");
  await expect(page.locator(".tracks").getByRole("link", { name: "来自 曲目列表", exact: true })).toBeVisible();
  const addedFrom = { kind: "playlist", id: playlist.playlistId, name: "双版本歌单" };
  async function verifyPlayback(button: typeof play, sourceTrackId: string, forced: boolean) {
    const [created] = await Promise.all([
      waitControlResponse(page, (r) => r.url().endsWith("/playback/sessions") && r.request().method() === "POST"),
      button.click(),
    ]);
    expect(created.ok(), await created.text()).toBe(true);
    const sent = created.request().postDataJSON();
    expect(sent).toMatchObject({ trackId: music.trackId, sourceTrackId });
    expect(sent).not.toHaveProperty("playbackOrigin");
    expect(sent).not.toHaveProperty("addedFrom");
    expect(sent.forcedSourceTrackId ?? null).toBe(forced ? sourceTrackId : null);
    await waitPlaying(page);
  }
  await verifyPlayback(play, current.sourceTrackId, false);
  await expand.click();
  const version = (name: string) => page.locator(".track-version").filter({ has: page.getByRole("button", { name: `播放来源版本 ${name}`, exact: true }) });
  const next = version(current.displayName).getByRole("button", { name: /设为下一首播放/ });
  await next.click(); await next.click();
  const [changed] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/matching/default-source")),
    version(other.displayName).getByRole("button", { name: "设为默认版本", exact: true }).click(),
  ]);
  expect(changed.ok()).toBe(true);
  await page.getByRole("button", { name: "播放队列", exact: true }).click();
  const entries = page.locator(".queue-list .queue-play");
  await expect(entries).toHaveCount(2);
  await verifyPlayback(entries.nth(0), other.sourceTrackId, false);
  await verifyPlayback(entries.nth(1), current.sourceTrackId, true);
  await page.goto(`${server.origin}/#/library`);
  await page.reload();
  await page.getByRole("button", { name: "播放队列", exact: true }).click();
  const restored = page.locator(".queue-list li").first();
  await restored.hover();
  await expect(restored.getByRole("link", { name: "来自 双版本歌单", exact: true })).toHaveAttribute("href", `#/playlists/${playlist.playlistId}`);
  await restored.getByRole("button", { name: "添加到歌单", exact: true }).click();
  await add.getByLabel("歌单名称").fill("保留加入来源");
  const [copied] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith("/playlists") && r.request().method() === "POST"),
    add.getByRole("button", { name: "保存", exact: true }).click(),
  ]);
  expect(copied.ok(), await copied.text()).toBe(true);
  const target = await copied.json();
  expect(target.bindings[0].entries[0]).toMatchObject({ source: { trackId: music.trackId }, addedFrom });
  await page.goto(`${server.origin}/#/playlists/${target.playlistId}`);
  await page.getByRole("button", { name: "更新歌单快照" }).click();
  const from = page.locator(".tracks").getByRole("link", { name: "来自 双版本歌单", exact: true });
  await expect(from).toBeVisible();
  const targetAPI = `${server.origin}/api/v1/playlists/${target.playlistId}`;
  const rule = await (await page.request.get(targetAPI)).json();
  const snapshot = await (await page.request.get(`${targetAPI}/snapshots/${rule.snapshotRevision}`)).json();
  expect(snapshot.items).toHaveLength(1);
  expect(snapshot.items[0]).toMatchObject({ source: { trackId: music.trackId }, addedFrom, provenance: [{ addedFrom }] });
  await from.click();
  await expect(page).toHaveURL(new RegExp(`/playlists/${playlist.playlistId}$`));
});
