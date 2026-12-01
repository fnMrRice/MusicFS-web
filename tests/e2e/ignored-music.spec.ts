import { expect, test } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { routeApi } from "../fixtures/control-mock";
import { track } from "../fixtures/dto";
import { musicPage } from "../fixtures/music-catalog";

let server: PreviewServer;
let origin: string;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Preview address unavailable");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => { await new Promise<void>(resolve => server.httpServer.close(() => resolve())); });

test("ignoring one version hides only that source and provides a restore-only view", async ({ page }) => {
  const sources = [
    { ...track, sourceTrackId: "source-a", displayName: "studio.wav" },
    { ...track, sourceTrackId: "source-b", displayName: "remaster.flac" },
  ];
  let ignored = false;
  const writes: boolean[] = [];
  await routeApi(page, async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith("/health/ready")) return route.fulfill({ json: {
      product: "MusicFS", ready: true, apiVersion: "1", instanceId: "ignored-music",
    } });
    if (url.pathname.endsWith("/auth/status")) return route.fulfill({ json: { authenticated: true } });
    if (url.pathname.endsWith("/library/sources/source-b/ignored") && request.method() === "PUT") {
      expect(request.headers()["idempotency-key"]).toBeTruthy();
      ignored = request.postDataJSON().ignored;
      writes.push(ignored);
      return route.fulfill({ status: 204 });
    }
    if (url.pathname.endsWith("/library/tracks")) {
      const ignoredOnly = url.searchParams.get("ignoredOnly") === "true";
      const versions = sources.filter(source => (source.sourceTrackId === "source-b" && ignored) === ignoredOnly);
      return route.fulfill({ json: musicPage(versions.length
        ? [{ ...versions[0], recordingId: "recording", title: "Studio session", versions }] : [], String(writes.length + 1)) });
    }
    return route.fulfill({ json: { items: [], nextCursor: null, nextAfter: null, libraryRevision: "1" } });
  });

  await page.goto(`${origin}/#/library`);
  await page.getByRole("button", { name: "展开 Studio session 的来源版本" }).click();
  await page.getByRole("button", { name: "remaster.flac 的更多操作" }).click();
  await page.getByRole("menuitem", { name: "忽略来源" }).click();
  await expect(page.getByRole("button", { name: /Studio session 的来源版本/ })).toHaveText("1 个来源版本");
  await expect(page.getByRole("button", { name: "remaster.flac 的更多操作" })).toHaveCount(0);

  await page.getByRole("button", { name: "全部曲目 的更多操作" }).click();
  await page.getByRole("menuitem", { name: "显示已忽略音乐" }).click();
  const view = page.getByRole("region", { name: "已忽略的音乐" });
  const table = view.getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table).toContainText("remaster.flac");
  await expect(table).not.toContainText("studio.wav");
  await expect(table.locator("button, a, input, select")).toHaveText(["取消忽略"]);
  await expect(view.getByRole("button", { name: /播放|收藏|队列|编辑/ })).toHaveCount(0);
  await table.getByRole("button", { name: "取消忽略" }).click();
  await expect(view.getByText("暂无已忽略的音乐")).toBeVisible();
  expect(writes).toEqual([true, false]);
  await view.getByRole("button", { name: "全部曲目" }).click();
  const expand = page.getByRole("button", { name: "展开 Studio session 的来源版本" });
  await expect(expand).toHaveText("2 个来源版本");
  await expand.click();
  await expect(page.getByRole("button", { name: "remaster.flac 的更多操作" })).toBeVisible();
});
