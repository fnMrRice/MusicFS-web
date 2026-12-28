import { useMemo, useState } from "react";
import type { AlbumDisc } from "../../../api/album-discs";
import type { Work } from "../../../api/works";
import type { WorkPackage } from "../../../api/work-packages";
import { useServices, useStore } from "../../../app/services";
import { duration } from "../../../components/ui";
import { tr } from "../../../i18n";
import { usePagePlayback } from "../../../player/use-page-playback";
import { sameSource } from "../../../player/queue-identity";
import { DiscPicker } from "../DiscPicker";
import { WorkCover } from "../WorkCover";
import { indexRecordings } from "./disc-recordings";

export function CDRecordings({ work, discs, copy }: { work: Work; discs: AlbumDisc[]; copy?: WorkPackage }) {
  const playback = usePagePlayback();
  const current = useStore(useServices().currentTrack);
  const [selected, select] = useState(discs.find(item => item.number)?.number ?? 0);
  const [preferred, prefer] = useState("");
  const [message, setMessage] = useState("");
  const disc = discs.find(item => item.number === selected) ?? discs[0];
  const getDisc = useMemo(() => indexRecordings(discs, copy?.nodes ?? []), [discs, copy]);
  const { rows, formats } = useMemo(() => getDisc(disc), [getDisc, disc]);
  const format = formats.includes(preferred) ? preferred : formats[0];
  const tracks = rows.map(({ info, choices }) => ({
    info, source: choices.find(choice => choice.format === format) ?? choices[0],
  }));
  const playable = tracks.flatMap(({ source }) => source ? [source.track] : []);
  return <section aria-label={tr("分碟曲目")} className="cd-recordings">
    <div className="cd-disc-heading">
      <WorkCover work={work} icon="disc" coverImage={disc.coverImage} />
      <div>
        <DiscPicker discs={discs} disc={disc} select={number => { select(number); setMessage(""); }} />
        <div className="work-actions">
          {formats.length > 1 && <label>{tr("优先格式")} <select value={format} onChange={event => prefer(event.target.value)}>
            {formats.map(value => <option key={value}>{value}</option>)}
          </select></label>}
          <button className="primary" disabled={!playable.length}
            onClick={() => playback.play(playable[0], playable)}>{tr("播放此碟")}</button>
          <button disabled={!playable.length} onClick={() => {
            playback.enqueue(playable);
            setMessage(tr("已将 {0} 条音轨加入队列。", { 0: playable.length }));
          }}>{tr("加入队列")}</button>
        </div>
      </div>
    </div>
    {message && <p role="status">{message}</p>}
    <ol className="cd-track-list">
      {tracks.map(({ info, source }) => <li key={info.number} className={sameSource(source?.track, current) ? "current" : ""}>
        <span className="muted">{String(info.number).padStart(2, "0")}</span>
        <button className="text-button" disabled={!source} aria-label={tr("播放音轨 {0}", { 0: info.title })}
          onClick={() => source && playback.play(source.track)}>{info.title}</button>
        <span className="muted cd-track-composer">{info.composer}</span>
        <small className="muted">{source ? `${source.format} · ${duration(source.track.durationMs)}` : tr("音轨暂不可用")}</small>
      </li>)}
    </ol>
  </section>;
}
