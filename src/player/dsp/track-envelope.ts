export interface TrackFadeSchedule {
  startsMs: readonly number[];
  endMs: number;
  durationMs: number;
  positionMs: number;
}

/** 用同一增益节点调度手动过渡和所有自然曲界，避免两个淡变叠乘。 */
export class TrackEnvelope {
  private scheduled?: TrackFadeSchedule;
  private origin = 0;
  private incomingUntil = 0;

  constructor(private context: BaseAudioContext, private gain: AudioParam) {}

  /** 由手动操作接管自动化，保留刚开始的播放、恢复或跳转淡入。 */
  interrupt(incomingMs = 0): void {
    this.scheduled = undefined;
    this.incomingUntil = this.context.currentTime + incomingMs / 1000;
  }

  schedule(plan: TrackFadeSchedule | null): void {
    const now = this.context.currentTime;
    const previous = this.scheduled;
    if (!plan) {
      if (!previous) return;
      this.interrupt();
      this.gain.cancelScheduledValues(now);
      this.gain.setValueAtTime(1, now);
      return;
    }
    const { startsMs, durationMs, positionMs, endMs } = plan;
    const origin = now - positionMs / 1000;
    // 进度事件只用于校正两个时钟的漂移。曲界本身在音频线程上执行。
    if (previous && previous.startsMs === startsMs && previous.durationMs === durationMs &&
        previous.endMs === endMs && Math.abs(origin - this.origin) < 0.025) return;
    this.scheduled = plan;
    this.origin = origin;
    const level = this.gain.value;
    this.gain.cancelScheduledValues(now);
    const at = (ms: number) => origin + ms / 1000;
    for (let i = 0; i < startsMs.length; i++) {
      const start = startsMs[i], end = startsMs[i + 1] ?? endMs;
      if (end <= positionMs) continue;
      const side = Math.min(durationMs, (end - start) / 2);
      let up = start + side;
      const down = end - side;
      if (start <= positionMs) {
        // 从曲中重新接入时直接衔接当前增益，短曲两侧最多各占半曲。
        if (this.incomingUntil > now) {
          this.gain.setValueAtTime(level, now);
          up = Math.min(positionMs + (this.incomingUntil - now) * 1000, (positionMs + end) / 2);
          this.incomingUntil = at(up);
        } else {
          if (i === 0) up = start;
          const elapsed = positionMs < up ? positionMs - start : end - positionMs;
          this.gain.setValueAtTime(Math.min(1, elapsed / side), now);
        }
      }
      if (up > positionMs) this.gain.linearRampToValueAtTime(1, at(up));
      if (down > Math.max(up, positionMs)) this.gain.setValueAtTime(1, at(down));
      this.gain.linearRampToValueAtTime(0, at(end));
    }
  }
}
