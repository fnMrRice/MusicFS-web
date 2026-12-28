import { tr, useLocale, statusText } from "../i18n";
import { useEffect, useState, type CSSProperties } from "react";
import { useServices, useStore } from "../app/services";
import { IconButton } from "../components/ui";
import { PlayerPanels } from "./PlayerPanels";
import { playbackFormat, playbackFormatTitle } from "./format";
import type { PlaybackMode } from "./playback-queue";
import { TrackCover } from "../components/TrackCover";
import { PlayerTime } from "./PlayerTime";
import { PlayerFavorite } from "./PlayerFavorite";

const playbackModes: { mode: PlaybackMode; icon: string; label: string }[] = [
  { mode: "sequence", icon: "sequence", label: "顺序播放" },
  { mode: "repeat-all", icon: "repeat", label: "列表循环" },
  { mode: "repeat-one", icon: "repeat-one", label: "单曲循环" },
  { mode: "shuffle", icon: "shuffle", label: "随机播放" },
];

export function PlayerBar() {
  useLocale();
  const s = useServices();
  const state = useStore(s.playerState);
  const q = useStore(s.queue);
  const modeIndex = playbackModes.findIndex((option) => option.mode === q.mode);
  const mode = playbackModes[modeIndex];
  const dsp = useStore(s.localDSP);
  const [seek, setSeek] = useState<number | null>(null);
  useEffect(() => {
    setSeek(null);
  }, [state.track?.sourceTrackId, state.track?.cue?.startFrames, state.playback?.attemptId]);
  const playback = state.playback;
  const range = playback?.seekableRange;
  const timelineStart = range?.startMs ?? 0;
  const durationMs = playback?.cueNext ? state.track?.durationMs : range?.endMs ?? state.track?.durationMs;
  const timelineEnd = durationMs || 1;
  const timelineStep = 100;
  const timelineSteps = Math.max(0, Math.floor((timelineEnd - timelineStart) / timelineStep));
  // 与原生滑块的步进取整一致，使填色终点始终贴合指示中心。
  const timelinePosition = timelineStart + timelineStep * Math.min(
    timelineSteps,
    Math.max(0, Math.round(((seek ?? state.positionMs) - timelineStart) / timelineStep)),
  );
  const progress = timelineEnd > timelineStart
    ? (timelinePosition - timelineStart) / (timelineEnd - timelineStart)
    : 0;
  const format = state.track ? playbackFormat(state.track, playback) : tr("暂无编码信息");
  const localEffects = dsp.supported && !dsp.error && dsp.config.enabled && dsp.config.chain.some((node) => node.enabled);
  const commit = (value: number) => {
    s.player.seek(value);
    setSeek(null);
  };
  return (
    <section className="player" aria-label={tr("播放器")}>
      <input
        className="timeline"
        style={{ "--timeline-progress": progress } as CSSProperties}
        type="range"
        aria-label={tr("曲目进度")}
        min={timelineStart}
        max={timelineEnd}
        step={timelineStep}
        value={timelinePosition}
        disabled={!range || playback?.seekMode === "none"}
        onChange={(e) => setSeek(Number(e.target.value))}
        onPointerUp={(e) => commit(Number(e.currentTarget.value))}
        onKeyUp={(e) => {
          if (
            [
              "ArrowLeft",
              "ArrowRight",
              "Home",
              "End",
              "PageUp",
              "PageDown",
            ].includes(e.key)
          )
            commit(Number(e.currentTarget.value));
        }}
      />
      <div className="now-playing">
        <TrackCover track={state.track} />
        <div>
          <strong>
            {state.track?.title || state.track?.displayName || tr("暂无音频")}
          </strong>
          <small>
            {state.track
              ? state.track.artists?.join(" / ") || tr("未知歌手")
              : tr("暂无作者")}
          </small>
          <small className="player-status" title={state.track ? playbackFormatTitle(state.track, playback) : format}>
            {format}
            {playback && localEffects && ` · ${tr("本地音效")}`}
          </small>
        </div>
        <PlayerFavorite key={state.track?.sourceTrackId} track={state.track} />
      </div>
      <div className="transport">
        <IconButton
          icon={mode.icon}
          label={tr("播放模式：{0}", { 0: tr(mode.label) })}
          onClick={() => s.setPlaybackMode(playbackModes[(modeIndex + 1) % playbackModes.length].mode)}
        />
        <IconButton
          icon="previous"
          label={tr("上一首")}
          disabled={!s.canNext(-1)}
          onClick={() => s.next(-1)}
        />
        <IconButton
          className="play-main"
          icon={state.wantsPlay ? "pause" : "play"}
          label={state.wantsPlay ? tr("暂停") : tr("播放")}
          disabled={!state.track || state.phase === "error" || (!playback && state.phase !== "paused")}
          onClick={() => s.player.toggle(s.playbackPreferences())}
        />
        <IconButton
          icon="next"
          label={tr("下一首")}
          disabled={!s.canNext(1)}
          onClick={() => s.next(1)}
        />
        <PlayerTime positionMs={seek ?? state.positionMs}
          durationMs={(state.track?.cue ? durationMs : state.track?.durationMs) ?? null} />
      </div>
      <PlayerPanels track={state.track} />
      {state.message && (
        <div className="playback-message" role="alert">
          {statusText(state.message)}
          {state.phase === "error" && (
            <button
              onClick={() => {
                if (state.track)
                  void s.player.select(state.track, s.playbackPreferences());
              }}
            >
              {tr("从头播放")}
            </button>
          )}
        </div>
      )}
      {dsp.error && state.track && <div className="playback-message" role="alert">{statusText(dsp.error)}</div>}
    </section>
  );
}
