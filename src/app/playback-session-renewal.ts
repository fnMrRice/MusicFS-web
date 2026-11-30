import { ApiError } from "../api/client";
import type { Playback } from "../api/types";

type ActivePlayback = Pick<Playback, "sessionId" | "expiresAt">;

function halfLifetime(expiresAt: string): number {
  const remaining = Date.parse(expiresAt) - Date.now();
  // 无效时间使用保守间隔，远期截止时间避免浏览器定时器溢出。
  return Number.isFinite(remaining) ? Math.max(1000, Math.min(remaining / 2, 24 * 3600_000)) : 15_000;
}

export class PlaybackSessionRenewal {
  private nextPlayback = 0;
  private playback: ActivePlayback | null = null;
  private playing = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private request: AbortController | null = null;

  constructor(private renew: (sessionId: string, signal: AbortSignal) => Promise<{ expiresAt: string }>) {}

  setPlayback(playback: ActivePlayback | null, playing: boolean): void {
    const changed = playback?.sessionId !== this.playback?.sessionId || playback?.expiresAt !== this.playback?.expiresAt;
    if (!changed && playing === this.playing) return;
    this.cancel();
    this.playback = playback;
    this.playing = playing;
    if (changed && playback) this.nextPlayback = Date.now() + halfLifetime(playback.expiresAt);
    this.schedule();
  }

  private cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.request?.abort();
    this.request = null;
  }

  private schedule(): void {
    if (!this.playing || !this.playback) return;
    const delay = this.nextPlayback - Date.now();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh();
    }, Math.max(0, delay));
  }

  private async refresh(): Promise<void> {
    const playback = this.playback;
    if (!playback) return;
    const request = new AbortController();
    this.request = request;
    try {
      const result = await this.renew(playback.sessionId, request.signal);
      if (request.signal.aborted) return;
      this.nextPlayback = Date.now() + halfLifetime(result.expiresAt);
    } catch (error) {
      if (request.signal.aborted || error instanceof ApiError && [401, 403, 404, 410].includes(error.status)) return;
      this.nextPlayback = Date.now() + 5000;
    } finally {
      if (this.request === request) this.request = null;
    }
    this.schedule();
  }
}
