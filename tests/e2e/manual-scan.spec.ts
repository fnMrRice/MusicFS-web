import { test, expect } from '@playwright/test';
import { basename } from 'node:path';
import { startDirectoryServer, type DirectoryTestServer } from './directory-server';
import { login, scanRequest, waitScan } from './helpers';
import { instanceIds } from '../fixtures/plugins';

let server: DirectoryTestServer;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  server = await startDirectoryServer();
});
test.afterAll(async () => { await server?.stop(); });

test('manual scan imports configured folders and refreshes the cached library', async ({ page }, info) => {
  await login(page, server);
  await page.getByRole('button', { name: '展开作品库', exact: true }).click();
  await page.getByRole('link', { name: '曲目列表', exact: true }).click();
  await expect(page.getByText('音乐库还很安静', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const local = page.getByRole('region', { name: '本地音乐', exact: true });
  const refresh = local.getByRole('button', { name: '刷新全部目录', exact: true });
  await expect(refresh).toBeDisabled();

  const api = page.request;
  const path = `${server.origin}/api/v1/admin/plugin-instances/${instanceIds.local}/configuration`;
  const config = await (await api.get(path)).json();
  const options = { ...config.importOptions.importDefaults, recursive: false, importLyrics: false, importArtwork: false };
  const response = await api.put(path, {
    headers: { Origin: server.origin, 'If-Match': config.revision, 'Idempotency-Key': crypto.randomUUID() },
    data: { importDefaults: options, musicRoots: [
      { id: 'first-root', name: basename(server.selectedRoot), path: server.locations.selected, importDefaults: options },
      { id: 'second-root', name: basename(server.secondSelectedRoot), path: server.locations.secondSelected, importDefaults: { ...options, recursive: true } },
    ] },
  });
  expect(response.status(), await response.text()).toBe(202);
  const operation = await response.json();
  await expect.poll(async () => (await (await api.get(`${server.origin}/api/v1/admin/plugin-operations/${operation.operationId}`)).json()).status).toBe('succeeded');
  await expect(refresh).toBeEnabled();
  const template = await scanRequest(api, server.origin);
  const submissions = template.rootIds.map((root: string) => page.waitForResponse(response =>
    response.url().endsWith(`/provider-instances/${instanceIds.local}/scan-jobs`)
    && response.request().method() === 'POST' && response.request().postDataJSON().rootIds[0] === root));
  await refresh.click();
  for (const submitted of await Promise.all(submissions)) {
    expect(submitted.status()).toBe(202);
    const body = submitted.request().postDataJSON();
    expect(body).toMatchObject({ mode: 'full', schemaRevision: template.schemaRevision, options: { refreshMetadata: true } });
    expect(body.rootIds).toHaveLength(1);
    const { jobId } = await submitted.json();
    expect((await waitScan(api, server.origin, jobId)).status).toBe('succeeded');
  }
  await local.screenshot({ path: info.outputPath('manual-scan-success.png') });
  const tracks = await (await api.get(`${server.origin}/api/v1/source-tracks`)).json();
  expect(tracks.items.map((track: { displayName: string }) => track.displayName).sort()).toEqual(['second-depth-one.wav', 'second-selected.wav', 'selected.wav']);
  await page.getByRole('link', { name: '曲目列表', exact: true }).click();
  for (const name of ['selected.wav', 'second-selected.wav', 'second-depth-one.wav']) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByText('音乐库还很安静', { exact: true })).toHaveCount(0);
});
