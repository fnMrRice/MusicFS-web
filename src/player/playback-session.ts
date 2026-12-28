import type { PlaybackApi } from "../api/playback";
import type { Capabilities, Playback, Preferences, SourceTrack } from "../api/types";
import { ControlQueue, isUncertain } from "./control-queue";
import { matchesCuePlayback, sessionPosition, type CueSequence } from "./cue-sequence";
import { playbackErrorMessage } from "./errors";
import { queueIdentity } from "./queue-identity";

interface Options {
  api: Pick<PlaybackApi, "create" | "control" | "close">;
  capabilities: Capabilities;
  preferences: Preferences;
  track: SourceTrack;
  sequence?: CueSequence;
  resumeMs?: number;
  signal: AbortSignal;
  confirm: (controls: ControlQueue, playback: Playback, attach: boolean) => void;
  fail: (message: string, closed?: boolean) => void;
}

export function playbackIssue(playback: Playback): string | null {
  if (playback.dspExecution !== "client" || playback.effectiveProcessing.some(step =>
    !step || typeof step !== "object" || !("type" in step) ||
    !["ncmDecrypt", "transcode"].includes(String(step.type))))
    return "服务端仍在处理音效或输出声道，请更新服务端后重新播放。";
  if (playback.resumeDecision === "continue") return null;
  return playback.resumeDecision === "restartRequired"
    ? "无法确认续播位置，请选择从头播放。"
    : "此来源暂不可播放，请选择其他歌曲。";
}

/** 创建和每一次定位、恢复共用同一分段契约。失效请求只释放资源。 */
export async function openPlaybackSession(options: Options) {
  const { track, sequence, signal, api, capabilities, preferences, resumeMs } = options;
  const [trackId, version] = queueIdentity(track);
  const key = crypto.randomUUID();
  const create = () => api.create(track.sourceTrackId, capabilities, preferences, key, signal,
    { trackId, forcedSourceTrackId: version || null, cue: track.cue, cueNext: sequence?.next });
  let playback: Playback;
  try {
    playback = await create();
  } catch (error) {
    if (signal.aborted || !isUncertain(error)) throw error;
    playback = await create();
  }
  if (signal.aborted) {
    void api.close(playback.sessionId).catch(() => {});
    return;
  }
  const controls = new ControlQueue(playback,
    (current, intent, id, abort) => api.control(current.sessionId, intent.kind, current.attemptId,
      intent.positionMs, id, intent.observedError, abort),
    confirm,
    error => { if (!signal.aborted) options.fail(playbackErrorMessage(error)); },
  );
  function confirm(current: Playback, attach: boolean) {
    if (signal.aborted) return;
    if (!matchesCuePlayback(track, sequence, current)) {
      controls.dispose();
      void api.close(current.sessionId).catch(() => {});
      options.fail("服务端返回的 CUE 分段不匹配，请刷新专辑后重试。", true);
      return;
    }
    options.confirm(controls, current, attach);
  }
  if (resumeMs && playback.seekableRange) {
    // 队列编辑导致后续曲目失效，先定位再连接音频，避免播放该曲的开头。
    confirm(playback, false);
    controls.seek(sessionPosition(playback, sequence, resumeMs));
  } else confirm(playback, true);
}
