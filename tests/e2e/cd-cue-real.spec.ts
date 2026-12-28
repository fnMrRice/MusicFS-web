import { expect, test, type Request } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { audioFixture } from "../fixtures/audio";
import { observeAudioBoundary } from "../fixtures/audio-probe";
import { observeControl, waitControlResponse } from "../fixtures/control-probe";
import { importRippedAlbum, inspectRippedAlbum, writeCover } from "./cd-rip";
import { startDirectoryServer } from "./directory-server";
import { decodedSignal, login, seekTo, waitPlaying } from "./helpers";

test("real CUE import, gapless playback, relative seek and queue restore use one audio source", async ({ page }) => {
  test.setTimeout(240_000);
  const server = await startDirectoryServer({ cdRips: true, audioTools: true });
  try {
    // 单独验证关闭淡变时曲界保持原始信号。开启淡变的曲界音量由 track-fades-real 覆盖。
    await page.addInitScript(() => {
      localStorage.setItem(`musicfs:${encodeURIComponent(location.origin + "/api/v1")}:preferences`,
        JSON.stringify({ fades: { enabled: false, trackMs: 300, pauseMs: 300, seekMs: 300 } }));
    });
    const title = "整轨测试";
    const directory = join(server.secondSelectedRoot, title);
    mkdirSync(directory);
    // 两段不同频率的合成信号，直接测量浏览器解码输出以识别错播和整轨回退。
    writeFileSync(join(directory, "album.wav"), audioFixture(17, time => time < 7 ? 440 : 880));
    writeFileSync(join(directory, "album.cue"), `TITLE "${title}"
PERFORMER "室内乐团"
FILE "album.wav" WAVE
  TRACK 01 AUDIO
    TITLE "第一段"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "第二段"
    INDEX 01 00:07:00
`);
    await writeCover(page, directory, 2);
    await login(page, server);
    const ranges = [{ startFrames: 0, endFrames: 525 }, { startFrames: 525 }];
    const { create, draft } = await inspectRippedAlbum(page, server, title);
    expect(draft.discs).toMatchObject([{ tracks: ranges.map((cue, index) => ({
      number: index + 1, source: "album.wav", cue,
    })) }]);
    const { work, imported } = await importRippedAlbum(page, create, title);
    expect(work.discs).toEqual(draft.discs);
    const audio = imported.nodes.filter(node => node.kind === "audio");
    expect(audio).toHaveLength(1);
    const sourceTrackId = audio[0].sourceTrackId;
    expect(sourceTrackId).toBeTruthy();
    const list = page.getByRole("region", { name: "分碟曲目" });
    const slider = page.getByRole("slider", { name: "曲目进度", exact: true });
    const titleBar = page.locator(".now-playing strong");
    const isCreate = (item: Request) => item.url().endsWith("/playback/sessions") && item.method() === "POST";
    let sessions = 0;
    observeControl(page).on("request", (item: Request) => { if (isCreate(item)) sessions++; });
    const checkTrack = async (index: number) => {
      const name = index === 0 ? "第一段" : "第二段";
      await expect(titleBar).toHaveText(name, { timeout: 20_000 });
      await expect(list.locator("li.current")).toHaveCount(1);
      await expect(list.locator("li.current")).toContainText(name);
      await expect(slider).toHaveAttribute("min", "0");
      await expect(slider).toHaveAttribute("max", index === 0 ? "7000" : "10000");
      await expect(page.locator(".time-secondary")).toHaveText(index === 0 ? "00:07" : "00:10");
    };
    const listen = async (frequency: number) => {
      await waitPlaying(page);
      const { peakHz, rms } = await decodedSignal(page);
      expect(rms).toBeGreaterThan(0.01);
      expect(Math.abs(peakHz - frequency)).toBeLessThan(35);
    };
    const play = async (index: number, name: string) => {
      const cue = ranges[index];
      const cueNext = index === 0 ? [ranges[1]] : undefined;
      const endMs = index === 0 ? 17000 : 10000;
      const [created] = await Promise.all([
        waitControlResponse(page, item => isCreate(item.request())),
        page.getByRole("button", { name, exact: true }).click(),
      ]);
      const request = created.request().postDataJSON();
      expect(request).toMatchObject({ sourceTrackId, cue });
      expect(request.cueNext).toEqual(cueNext);
      expect(created.status(), await created.text()).toBe(201);
      const playback = await created.json();
      expect(playback).toMatchObject({ cue, sourceTrackId, deliveryMode: "processed",
        positionOriginMs: 0, seekableRange: { startMs: 0, endMs } });
      expect(playback.cueNext).toEqual(cueNext);
      await checkTrack(index);
      await listen(index === 0 ? 440 : 880);
      return playback;
    };
    const first = await play(0, "播放此碟");
    const finishBoundary = await observeAudioBoundary(page, 7);
    // 不操作播放器，自然通过第 7 秒。仅界面切到第二曲，原生时钟与音频继续前进。
    await checkTrack(1);
    await listen(880);
    const boundary = await finishBoundary();
    expect(boundary).toMatchObject({ sameElement: true, sameSource: true, events: [] });
    expect(boundary.before).toBeGreaterThan(0);
    expect(boundary.after).toBeGreaterThan(0);
    expect(boundary.minRms).toBeGreaterThan(0.003);
    expect(boundary.seconds).toBeGreaterThan(7);
    expect(Math.abs(Number(await slider.inputValue()) - (boundary.seconds - 7) * 1000)).toBeLessThan(800);
    expect(sessions).toBe(1);

    const [seek] = await Promise.all([
      waitControlResponse(page, item => item.url().endsWith("/seek")),
      seekTo(page, 3),
    ]);
    expect(seek.request().postDataJSON()).toMatchObject({ attemptId: first.attemptId, positionMs: 10000 });
    expect(seek.ok(), await seek.text()).toBe(true);
    const located = await seek.json();
    expect(located).toMatchObject({ sessionId: first.sessionId, sourceTrackId, deliveryMode: "processed",
      cue: ranges[0], cueNext: [ranges[1]], positionOriginMs: 10000, seekableRange: { startMs: 0, endMs: 17000 } });
    expect(located.attemptId).not.toBe(first.attemptId);
    await expect(page.locator("audio")).toHaveAttribute("src", located.streamUrl);
    await checkTrack(1);
    await listen(880);
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThanOrEqual(3000);
    expect(sessions).toBe(1);

    await page.reload();
    await expect(titleBar).toHaveText("第二段");
    expect(sessions).toBe(1);
    await play(1, "播放");
    await play(0, "上一首");
    expect(sessions).toBe(3);
    // 列表循环仍按正向连续曲目播放。改为单曲循环后须隔离原流中的第二段，保留当前进度。
    await page.getByRole("button", { name: "播放模式：顺序播放" }).click();
    expect(sessions).toBe(3);
    const [single, resume] = await Promise.all([
      waitControlResponse(page, item => isCreate(item.request())),
      waitControlResponse(page, item => item.url().endsWith("/seek")),
      page.getByRole("button", { name: "播放模式：列表循环" }).click(),
    ]);
    expect(single.request().postDataJSON()).not.toHaveProperty("cueNext");
    expect(single.request().postDataJSON().cue).toEqual(ranges[0]);
    const position = resume.request().postDataJSON().positionMs;
    expect(position).toBeGreaterThan(300);
    expect(position).toBeLessThan(7000);
    const resumed = await resume.json();
    expect(resumed).toMatchObject({ cue: ranges[0], positionOriginMs: position, seekableRange: { endMs: 7000 } });
    await expect(page.locator("audio")).toHaveAttribute("src", resumed.streamUrl);
    await listen(440);
    expect(sessions).toBe(4);
  } finally { await server.stop(); }
});
