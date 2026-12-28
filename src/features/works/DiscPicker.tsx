import type { AlbumDisc } from "../../api/album-discs";
import { tr } from "../../i18n";
import "./cd-discs.css";

export function DiscPicker({ discs, disc, select }: {
  discs: AlbumDisc[]; disc: AlbumDisc; select: (number: number) => void;
}) {
  return <div className="cd-disc-picker" role="group" aria-label={tr("选择碟片")}>
    {discs.map(item => <button type="button" key={item.number} aria-pressed={item.number === disc.number}
      onClick={() => select(item.number)}>{item.number ? `Disc ${item.number}` : discs.length > 1 ? tr("其他曲目") : tr("曲目")}</button>)}
    <span className="muted">{tr("{0} 首曲目", { 0: disc.tracks.length })}</span>
  </div>;
}
