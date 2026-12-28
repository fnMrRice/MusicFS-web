import { useLayoutEffect, useRef, useState } from "react";
import { MAX_DISCS, MAX_DISC_TRACKS, type AlbumDisc, type DiscTrack } from "../../api/album-discs";
import { MAX_CUE_FRAMES } from "../../api/cue";
import { Modal } from "../../components/Modal";
import { tr } from "../../i18n";
import { CDAlbumCoverInput } from "./CDAlbumCoverInput";
import { DiscPicker } from "./DiscPicker";
import { nextNumber } from "./cd-tracks";

export function CDDiscEditor({ discs, change, onBusyChange }: {
  discs: AlbumDisc[]; change: (discs: AlbumDisc[]) => void; onBusyChange: (busy: boolean) => void;
}) {
  const [selected, select] = useState(discs[0]?.number);
  const [clearing, setClearing] = useState(false);
  const lastTitle = useRef<HTMLInputElement>(null);
  const focusNew = useRef(false);
  useLayoutEffect(() => {
    if (focusNew.current) lastTitle.current?.focus();
    focusNew.current = false;
  }, [discs]);
  const disc = discs.find(item => item.number === selected) ?? discs[0];
  const update = (patch: Partial<AlbumDisc>) => change(discs.map(item => item === disc ? { ...disc, ...patch } : item));
  const edit = (index: number, patch: Partial<DiscTrack>) => update({
    tracks: disc.tracks.map((item, i) => index === i ? { ...item, ...patch } : item),
  });
  function addDisc() {
    const number = nextNumber(discs);
    change([...discs, { number, tracks: [] }]);
    select(number);
  }
  function removeDisc() {
    if (discs.length === 1) return setClearing(true);
    const remaining = discs.filter(item => item !== disc);
    select(remaining[Math.min(discs.indexOf(disc), remaining.length - 1)].number);
    change(remaining);
  }
  function addTrack() {
    focusNew.current = true;
    update({ tracks: [...disc.tracks, { number: nextNumber(disc.tracks), title: "", composer: "" }] });
  }
  return <section className="cd-disc-editor" aria-label={tr("分碟曲目")}>
    <div className="cd-disc-heading">
      <h3>{tr("分碟曲目")}</h3>
      <button type="button" disabled={discs.length >= MAX_DISCS} onClick={addDisc}>{tr("添加碟片")}</button>
      {disc && <button type="button" onClick={() => setClearing(true)}>{tr("清空分碟")}</button>}
    </div>
    {disc && <>
      <DiscPicker discs={discs} disc={disc} select={select} />
      <CDAlbumCoverInput key={disc.number} label={tr("碟片封面")} value={disc.coverImage}
        change={coverImage => update({ coverImage })} onBusyChange={onBusyChange} />
      {!!disc.tracks.length && <div className="cd-disc-fields" key={`tracks-${disc.number}`}>
        {disc.tracks.map((track, i) => <div key={i} className="cd-track-fields">
          <label>{tr("曲号")}<input type="number" min={1} max={MAX_DISC_TRACKS} required value={track.number || ""}
            onChange={event => edit(i, { number: Number(event.target.value) })} /></label>
          <label>{tr("曲名")}<input ref={i === disc.tracks.length - 1 ? lastTitle : null} required maxLength={256} value={track.title}
            onChange={event => edit(i, { title: event.target.value })} /></label>
          <label>{tr("作曲")}<input maxLength={256} value={track.composer}
            onChange={event => edit(i, { composer: event.target.value })} /></label>
          <button type="button" aria-label={tr("移除曲目 {0}", { 0: track.title || i + 1 })}
            onClick={() => update({ tracks: disc.tracks.filter((_, index) => i !== index) })}>{tr("移除")}</button>
          <details className="cd-track-source">
            <summary>{tr("绑定音频")} {track.source}{track.cue && " · CUE"}</summary>
            <label>{tr("副本内的相对路径（留空解除绑定）")}
              <input placeholder="Disc 1/01.wav" value={track.source ?? ""}
                onChange={event => edit(i, { source: event.target.value.trim() ? event.target.value : undefined, cue: undefined })} />
            </label>
            {track.source && <>
              <div className="cd-cue-fields">
                <label>{tr("CUE 起始帧")}<input type="number" min={0} max={MAX_CUE_FRAMES - 1}
                  value={track.cue?.startFrames ?? ""} placeholder={tr("留空播放整轨")}
                  onChange={event => edit(i, { cue: event.target.value
                    ? { ...track.cue, startFrames: Number(event.target.value) } : undefined })} /></label>
                <label>{tr("CUE 结束帧")}<input type="number" min={1} max={MAX_CUE_FRAMES} disabled={!track.cue}
                  value={track.cue?.endFrames ?? ""} placeholder={tr("留空至文件末尾")}
                  onChange={event => edit(i, { cue: { startFrames: track.cue!.startFrames,
                    endFrames: event.target.value ? Number(event.target.value) : undefined } })} /></label>
              </div>
              <small className="muted">{tr("每秒 75 帧。更换路径会清除原分段。")}</small>
            </>}
          </details>
        </div>)}
      </div>}
      <div className="cd-disc-heading">
        <button type="button" disabled={disc.tracks.length >= MAX_DISC_TRACKS} onClick={addTrack}>{tr("添加曲目")}</button>
        <button type="button" onClick={removeDisc}>{tr("移除此碟")}</button>
      </div>
    </>}
    {clearing && <Modal title={tr("清空分碟")} close={() => setClearing(false)}>
      <p>{tr("保存后将清空全部碟片和曲目资料，保留本地副本文件。")}</p>
      <div className="work-actions">
        <button type="button" onClick={() => { setClearing(false); change([]); }}>{tr("确认清空")}</button>
        <button type="button" onClick={() => setClearing(false)}>{tr("取消")}</button>
      </div>
    </Modal>}
  </section>;
}
