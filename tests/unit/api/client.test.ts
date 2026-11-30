import { describe, expect, it, vi } from 'vitest';
import { AuthApi } from '../../../src/api/auth';
import { ApiClient, ApiError, errorMessage } from '../../../src/api/client';

describe('API boundary (Mock fetch)', () => {
  it('uses the token just for verification and restores or signs out through the browser cookie', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_path, init) => init?.method === 'DELETE'
      ? new Response(null, { status: 204 }) : Response.json({ authenticated: true }));
    const auth = new AuthApi(new ApiClient(fetcher));
    await expect(auth.login('test-token')).resolves.toEqual({ authenticated: true });
    await expect(auth.restore()).resolves.toEqual({ authenticated: true });
    await auth.logout();
    expect(fetcher.mock.calls.map(([path, init]) =>
      [path, init?.method, new Headers(init?.headers).get('Authorization'), init?.credentials])).toEqual([
      ['/api/v1/auth/status', 'GET', 'Bearer test-token', 'same-origin'],
      ['/api/v1/auth/status', 'GET', null, 'same-origin'],
      ['/api/v1/auth/status', 'DELETE', null, 'same-origin'],
    ]);
  });
  it('does not clear a newer session when an old request returns unauthorized', async () => {
    let finish!: (response: Response) => void;
    const client = new ApiClient(vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    client.authGeneration++; client.onUnauthorized = vi.fn();
    const old = client.request('/online-instances');
    client.authGeneration++;
    finish(new Response(JSON.stringify({ error: { code: 'AUTH_REQUIRED' } }), { status: 401 }));
    await expect(old).rejects.toMatchObject({ status: 401 });
    expect(client.onUnauthorized).not.toHaveBeenCalled();
  });
  it('normalizes a structured unauthorized response and clears identity', async () => {
    const client = new ApiClient(vi.fn(async () => new Response(JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'Auth required', requestId: 'r1' } }), { status: 401 })));
    client.onUnauthorized = vi.fn();
    await expect(client.request('/auth/status')).rejects.toMatchObject({ code: 'AUTH_REQUIRED', status: 401, requestId: 'r1' });
    expect(client.onUnauthorized).toHaveBeenCalledOnce();
  });
  it('sends a stable idempotency key but never retries a mutation automatically', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 204 })); const client = new ApiClient(fetcher);
    await client.request('/test', { method: 'POST', body: {}, idempotencyKey: 'key' });
    expect(fetcher).toHaveBeenCalledOnce();
    const options = (fetcher.mock.calls as unknown as [string, RequestInit][])[0][1];
    expect(new Headers(options.headers).has('Authorization')).toBe(false);
    expect(new Headers(options.headers).get('Idempotency-Key')).toBe('key');
    expect(options.credentials).toBe('same-origin');
  });
  it('distinguishes deliberate cancellation from network failure', async () => {
    const controller = new AbortController(); controller.abort();
    const client = new ApiClient(vi.fn(async () => { throw new TypeError('failed'); }));
    await expect(client.request('/test', { signal: controller.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(client.request('/test')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
  it('does not expose server error details that could contain secrets', () => {
    expect(errorMessage(new ApiError('HTTP_ERROR', 'secret=bootstrap', 500))).not.toContain('bootstrap');
  });
  it('reports rate limits with the supplied wait time and request ID', () => {
    expect(errorMessage(new ApiError('RATE_LIMITED', '', 429, 'r1', 5)))
      .toBe('请求过于频繁，请在 5 秒后重试。 请求编号：r1');
    expect(errorMessage(new ApiError('RATE_LIMITED', ''))).toBe('请求过于频繁，请稍后再试。');
    expect(errorMessage(new ApiError('HTTP_ERROR', '', 429))).toBe('请求过于频繁，请稍后再试。');
  });
});
