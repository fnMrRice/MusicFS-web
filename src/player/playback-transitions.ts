import type { AudioPort } from "./audio-adapter";
import type { CueSequence } from "./cue-sequence";
import type { PlayerState } from "./state";
import { trackPosition } from "./timeline";

export interface FadeSettings {
  enabled: boolean;
  trackMs: number;
  pauseMs: number;
  seekMs: number;
}

export const defaultFadeSettings: FadeSettings = { enabled: true, trackMs: 300, pauseMs: 300, seekMs: 300 };

export function normalizeFadeSettings(settings: Partial<FadeSettings>): FadeSettings {
  const duration = (value: number | undefined, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(2000, Math.round(value))) : fallback;
  return {
    enabled: typeof settings.enabled === "boolean" ? settings.enabled : defaultFadeSettings.enabled,
    trackMs: duration(settings.trackMs, defaultFadeSettings.trackMs),
    pauseMs: duration(settings.pauseMs, defaultFadeSettings.pauseMs),
    seekMs: duration(settings.seekMs, defaultFadeSettings.seekMs),
  };
}

type Transition = "trackMs" | "seekMs" | "pauseMs";
const singleTrack = [0];

function sessionEnd(state: PlayerState, audio: AudioPort) {
  const range = state.playback?.seekableRange;
  if (state.playback?.seekMode === "byteRange" && audio.durationSeconds && Number.isFinite(audio.durationSeconds))
    return state.playback.positionOriginMs + audio.durationSeconds * 1000;
  return range?.growing ? state.track?.durationMs : range?.endMs ?? state.track?.durationMs;
}

export class PlaybackTransitions {
  private settings = defaultFadeSettings;
  private active: Transition | null = null;
  private incoming = false;
  private pendingPause: Promise<void> | undefined;
  userPaused = false;

  get pausing(): boolean { return !!this.pendingPause; }

  configure(settings: FadeSettings, audio: AudioPort | null): void {
    this.settings = normalizeFadeSettings(settings);
    if (this.active && !this.duration(this.active)) this.reset(audio);
  }

  private duration(kind: Transition): number {
    return this.settings.enabled ? this.settings[kind] : 0;
  }

  switchTrack(audio: AudioPort | null, state: PlayerState, sequence?: CueSequence) {
    const { playback, phase, wantsPlay } = state;
    if (!audio || !playback || !wantsPlay || phase !== "playing") return;
    // 手动离开整轨时最多播放到当前曲末，禁止为等待淡出而听到后续分段。
    const end = sequence && playback.seekableRange ? sequence.offset + sequence.duration(playback.seekableRange.endMs)
      : sessionEnd(state, audio);
    const position = Math.max(trackPosition(playback, audio.seconds), state.positionMs + (sequence?.offset ?? 0));
    const limit = end == null ? Infinity : Math.min((end - (sequence?.offset ?? 0)) / 2, Math.floor(end - position));
    return this.fadeOut("trackMs", audio, limit);
  }

  fadeOut(kind: Transition, audio: AudioPort | null, limit = Infinity): Promise<void> | undefined {
    const duration = Math.min(limit, this.duration(kind));
    if (duration <= 0 || !audio?.fadeOut) return;
    this.active = kind;
    this.incoming = false;
    return audio.fadeOut(duration);
  }

  prepareIncoming(kind: Transition): void {
    this.active = this.duration(kind) ? kind : null;
    this.incoming = this.active !== null;
  }

  fadeIn(audio: AudioPort): void {
    if (this.incoming && this.active) audio.fadeIn?.(this.duration(this.active));
    this.incoming = false;
  }

  syncTrackFades(audio: AudioPort | null, state: PlayerState, sequence?: CueSequence): void {
    if (!audio?.scheduleTrackFades) return;
    const { playback, phase, wantsPlay } = state;
    const endMs = sessionEnd(state, audio);
    const durationMs = this.duration("trackMs");
    if (!playback || !wantsPlay || phase !== "playing" || !durationMs || !endMs || !Number.isFinite(endMs))
      return audio.scheduleTrackFades(null);
    audio.scheduleTrackFades({
      startsMs: sequence?.startsMs ?? singleTrack, endMs, durationMs,
      positionMs: trackPosition(playback, audio.seconds),
    });
  }

  pause(audio: AudioPort | null, audible: boolean): void {
    this.userPaused = true;
    const pending = audible ? this.fadeOut("pauseMs", audio) : undefined;
    this.pendingPause = pending;
    if (pending) {
      void pending.then(() => {
        if (this.pendingPause === pending) this.finishPause(audio);
      });
    } else audio?.pause();
  }

  private finishPause(audio: AudioPort | null): void {
    if (this.pendingPause) {
      this.pendingPause = undefined;
      audio?.pause();
    }
  }

  resume(audio: AudioPort | null): boolean {
    const reversing = !!this.pendingPause && !!audio && !audio.ended;
    this.pendingPause = undefined;
    this.userPaused = false;
    this.prepareIncoming("pauseMs");
    if (audio) {
      if (reversing) {
        // 暂停尚未真正生效，从淡出途中的音量平滑回升。
        audio.fadeIn?.(this.duration("pauseMs"), true);
        this.incoming = false;
      } else if (this.incoming) this.fadeIn(audio);
      else audio.cancelFade?.();
    }
    return reversing;
  }

  reset(audio: AudioPort | null): void {
    this.finishPause(audio);
    this.active = null;
    this.incoming = false;
    audio?.cancelFade?.();
  }

  stop(): void {
    this.pendingPause = undefined;
    this.userPaused = false;
    this.reset(null);
  }
}
