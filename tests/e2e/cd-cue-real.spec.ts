import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { audioFixture } from "../fixtures/audio";
import { waitControlResponse } from "../fixtures/control-probe";
import { importRippedAlbum, inspectRippedAlbum, writeCover } from "./cd-rip";
import { startDirectoryServer } from "./directory-server";
import { decodedSignal, login, seekTo, waitPlaying } from "./helpers";

test("real CUE import, segment playback and relative seek use one audio source", async ({ page }) => {
  test.setTimeout(240_000);
  const server = await startDirectoryServer({ cdRips: true, audioTools: true });
  try {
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
    const listen = async (frequency: number) => {
      await waitPlaying(page);
      const { peakHz, rms } = await decodedSignal(page);
      expect(rms).toBeGreaterThan(0.01);
      expect(Math.abs(peakHz - frequency)).toBeLessThan(35);
    };
    const play = async (index: number, name: string) => {
      const cue = ranges[index];
      const endMs = index === 0 ? 7000 : 10000;
      const [created] = await Promise.all([
        waitControlResponse(page, item => item.url().endsWith("/playback/sessions") && item.request().method() === "POST"),
        page.getByRole("button", { name, exact: true }).click(),
      ]);
      expect(created.request().postDataJSON()).toMatchObject({ sourceTrackId, cue });
      expect(created.status(), await created.text()).toBe(201);
      expect(await created.json()).toMatchObject({ cue, sourceTrackId, deliveryMode: "processed",
        positionOriginMs: 0, seekableRange: { startMs: 0, endMs } });
      await expect(slider).toHaveAttribute("max", String(endMs));
      await expect(list.locator("li.current")).toHaveText(new RegExp(index === 0 ? "第一段" : "第二段"));
      await listen(index === 0 ? 440 : 880);
    };
    await play(0, "播放此碟");
    await play(1, "下一首");
    const [seek] = await Promise.all([
      waitControlResponse(page, item => item.url().endsWith("/seek")),
      seekTo(page, 3),
    ]);
    expect(seek.request().postDataJSON().positionMs).toBe(3000);
    expect(await seek.json()).toMatchObject({ sourceTrackId, cue: ranges[1], positionOriginMs: 3000 });
    await listen(880);
    await page.reload();
    await expect(page.locator(".now-playing strong")).toHaveText("第二段");
    await play(1, "播放");
    await play(0, "上一首");
  } finally { await server.stop(); }
});
