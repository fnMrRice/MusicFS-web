import { usePagePlayback } from "../player/use-page-playback";
import { useEffect, useRef, useState } from "react";
import { useServices } from "../app/services";
import { errorMessage } from "../api/client";
import { resolveOnlineAudio } from "../api/online-audio";
import { withRateLimitRetry } from "../api/rate-limit";
import { ErrorNotice } from "../components/ui";
import { tr } from "../i18n";

export function useOnlineAudioActions(instance: string, external: string | undefined, selection: "track" | "source") {
  const s = useServices();
  const playback = usePagePlayback(instance);
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => { request.current?.abort(); }, [instance, external]);
  async function resolve(action: "play" | "next" | "enqueue") {
    if (!external || request.current) return;
    const controller = new AbortController();
    const release = action === "play" ? s.onlinePlaylistPlayback.beginSingleTrack(controller) : undefined;
    request.current = controller;
    setBusy(true);
    setError(null);
    try {
      const track = await withRateLimitRetry(
        () => resolveOnlineAudio(s.client, instance, external, controller.signal, selection), controller.signal);
      if (controller.signal.aborted) return;
      if (action === "play") playback.play(track);
      else if (action === "next") playback.playNext([track]);
      else playback.enqueue([track]);
    } catch (e) {
      if (!controller.signal.aborted) setError(errorMessage(e));
    } finally {
      release?.();
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return { busy, error, play: () => void resolve("play"), playNext: () => void resolve("next"),
    enqueue: () => void resolve("enqueue"), cancel: () => request.current?.abort() };
}

export function OnlineAudioFeedback({ busy, error, cancel }: ReturnType<typeof useOnlineAudioActions>) {
  return <>
    {busy && <span role="status"> {tr("正在准备音频…")} <button type="button" onClick={cancel}>{tr("取消")}</button></span>}
    <ErrorNotice error={error} />
  </>;
}
