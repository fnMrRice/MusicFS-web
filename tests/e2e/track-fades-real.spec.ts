import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { audioFixture } from "../fixtures/audio";
import { observeAudioBoundary } from "../fixtures/audio-probe";
import { waitControlResponse } from "../fixtures/control-probe";
import { importRippedAlbum, inspectRippedAlbum, writeCover } from "./cd-rip";
import { startDirectoryServer } from "./directory-server";
import { decodedSignal, login, waitPlaying } from "./helpers";

interface Sample { ms: number; rms: number }

// 在浏览器同一时钟域观察 ended 与实际发帧的先后，避免跨进程事件转发的时序偏差。
async function recordPlayback(page: Page) {
  const recorder = await page.evaluateHandle(() => {
    const scope = window as unknown as { musicfsAudioProbe?: { analyser: AnalyserNode } };
    const samples = new Map<HTMLAudioElement, Sample[]>();
    const events: string[] = [];
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (this.url.endsWith("/api/v1/control") && typeof data === "string") {
        const frame = JSON.parse(data);
        if (frame.type === "request" && frame.method === "POST" && frame.path === "/playback/sessions")
          events.push("create");
      }
      send.call(this, data);
    };
    const listeners = new AbortController();
    for (const type of ["playing", "ended"]) {
      document.addEventListener(type, event => {
        if (!(event.target instanceof HTMLAudioElement)) return;
        if (type === "playing") {
          if (samples.has(event.target)) return;
          samples.set(event.target, []);
        }
        events.push(type);
      }, { capture: true, signal: listeners.signal });
    }
    const buffer = new Float32Array(2048);
    const timer = window.setInterval(() => {
      const audio = document.querySelector("audio");
      const analyser = scope.musicfsAudioProbe?.analyser;
      if (!analyser || !audio || audio.paused || audio.ended) return;
      analyser.getFloatTimeDomainData(buffer);
      const rms = Math.sqrt(buffer.reduce((sum, value) => sum + value * value, 0) / buffer.length);
      samples.get(audio)?.push({ ms: audio.currentTime * 1000, rms });
    }, 20);
    return () => {
      window.clearInterval(timer);
      listeners.abort();
      WebSocket.prototype.send = send;
      return { events, tracks: [...samples.values()] };
    };
  });
  return async () => {
    try { return await recorder.evaluate(stop => stop()); }
    finally { await recorder.dispose(); }
  };
}

function mean(samples: Sample[], from: number, to: number) {
  const selected = samples.filter(sample => sample.ms >= from && sample.ms < to);
  expect(selected.length, `Samples between ${from} and ${to} ms`).toBeGreaterThan(1);
  return selected.reduce((sum, sample) => sum + sample.rms, 0) / selected.length;
}

function checkEnvelope(samples: Sample[], startMs: number, endMs: number) {
  // 每一曲都用自身稳定期校准，避免把编解码音量差异误判为淡入或淡出。
  const steady = mean(samples, startMs + 1900, startMs + 2700);
  expect(steady).toBeGreaterThan(0.01);
  const rising = mean(samples, startMs + 320, startMs + 500);
  const middle = mean(samples, startMs + 740, startMs + 960);
  const high = mean(samples, startMs + 1250, startMs + 1450);
  expect(rising).toBeGreaterThan(steady * 0.01);
  expect(rising).toBeLessThan(steady * 0.4);
  expect(middle).toBeGreaterThan(rising * 1.4);
  expect(middle).toBeLessThan(high * 0.85);
  expect(high).toBeGreaterThan(steady * 0.65);
  const early = mean(samples, endMs - 1400, endMs - 1150);
  const falling = mean(samples, endMs - 870, endMs - 620);
  const late = mean(samples, endMs - 350, endMs - 150);
  expect(early).toBeGreaterThan(steady * 0.65);
  expect(falling).toBeLessThan(early * 0.85);
  expect(late).toBeLessThan(falling * 0.7);
  expect(late).toBeGreaterThan(steady * 0.01);
}

test("real CD playback fades across same-stream CUE boundaries and independently opened files", async ({ page }, info) => {
  test.setTimeout(240_000);
  const server = await startDirectoryServer({ cdRips: true, audioTools: true });
  try {
    const title = "跨文件淡出淡入";
    const directory = join(server.secondSelectedRoot, title);
    mkdirSync(directory);
    writeFileSync(join(directory, "01.wav"), audioFixture(10, t => t < 5 ? 440 : 880));
    writeFileSync(join(directory, "02.wav"), audioFixture(6, () => 1320));
    writeFileSync(join(directory, "album.cue"), `TITLE "${title}"
PERFORMER "室内乐团"
FILE "01.wav" WAVE
  TRACK 01 AUDIO
    TITLE "第一段"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "第二段"
    INDEX 01 00:05:00
FILE "02.wav" WAVE
  TRACK 03 AUDIO
    TITLE "另一文件"
    INDEX 01 00:00:00
`);
    await writeCover(page, directory, 2);
    await login(page, server);
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("navigation", { name: "设置分类" }).getByRole("button", { name: "播放配置", exact: true }).click();
    await page.getByRole("checkbox", { name: "淡出淡入", exact: true }).check();
    await page.getByLabel("切歌淡出淡入时长（毫秒）", { exact: true }).fill("1500");
    await page.getByRole("checkbox", { name: "自动音量平衡", exact: true }).uncheck();
    const { create } = await inspectRippedAlbum(page, server, title);
    const { imported } = await importRippedAlbum(page, create, title);
    const first = imported.nodes.find(node => node.path === "01.wav")!.sourceTrackId;
    const second = imported.nodes.find(node => node.path === "02.wav")!.sourceTrackId;
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);

    const listen = async (name: string, frequency: number, lengthMs: number, startSeconds = 0) => {
      await expect(page.locator(".now-playing strong")).toHaveText(name, { timeout: 20_000 });
      await expect(page.getByRole("region", { name: "分碟曲目" }).locator("li.current")).toContainText(name);
      await expect(page.getByRole("slider", { name: "曲目进度" })).toHaveAttribute("max", String(lengthMs));
      await waitPlaying(page);
      await expect.poll(() => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(startSeconds + 1.6);
      const signal = await decodedSignal(page);
      expect(signal.rms).toBeGreaterThan(0.01);
      expect(Math.abs(signal.peakHz - frequency)).toBeLessThan(35);
    };
    const session = () => waitControlResponse(page, response =>
      response.url().endsWith("/playback/sessions") && response.request().method() === "POST");
    const finish = await recordPlayback(page);
    const [initial] = await Promise.all([session(), page.getByRole("button", { name: "播放此碟" }).click()]);
    expect(initial.status(), await initial.text()).toBe(201);
    expect(initial.request().postDataJSON()).toMatchObject({
      sourceTrackId: first, cue: { startFrames: 0, endFrames: 375 }, cueNext: [{ startFrames: 375 }],
    });
    const opened = await initial.json();
    expect(opened).toMatchObject({ sourceTrackId: first, deliveryMode: "processed", seekableRange: { endMs: 10000 } });
    await listen("第一段", 440, 5000);
    const finishBoundary = await observeAudioBoundary(page, 5);
    // 不手动切歌。第二个文件必须等第一个文件结束后再开独立会话。
    const [next, boundary] = await Promise.all([session(), listen("第二段", 880, 5000, 5).then(finishBoundary)]);
    expect(boundary).toMatchObject({ sameElement: true, sameSource: true, events: [] });
    expect(boundary.before).toBeGreaterThan(0);
    expect(boundary.after).toBeGreaterThan(0);
    expect(boundary.seconds).toBeGreaterThan(5);

    expect(next.status(), await next.text()).toBe(201);
    const request = next.request().postDataJSON();
    expect(request.sourceTrackId).toBe(second);
    expect(request).not.toHaveProperty("cue");
    expect(request).not.toHaveProperty("cueNext");
    const following = await next.json();
    expect(following.sourceTrackId).toBe(second);
    expect(following.sessionId).not.toBe(opened.sessionId);
    await listen("另一文件", 1320, 6000);
    await expect(page.locator("audio")).toHaveJSProperty("ended", true);
    const recording = await finish();
    await info.attach("track-fades-real", { body: JSON.stringify({ ...recording, boundary }), contentType: "application/json" });
    expect(recording.events).toEqual(["create", "playing", "ended", "create", "playing", "ended"]);
    expect(recording.tracks).toHaveLength(2);
    // 同一文件第 5 秒附近的音量应先降后升，媒体时钟保持连续。
    expect(boundary.minRms).toBeLessThan(mean(recording.tracks[0], 1900, 2700) * 0.25);
    checkEnvelope(recording.tracks[0], 0, 5000);
    checkEnvelope(recording.tracks[0], 5000, 10000);
    checkEnvelope(recording.tracks[1], 0, 6000);
  } finally { await server.stop(); }
});
