import type { ScrapeCandidate } from "../../api/scrapers";
import type { WorkInput } from "../../api/works";
import { Modal } from "../../components/Modal";
import { tr } from "../../i18n";
import { externalLink } from "../scrapers/fields";
import { ScraperSearch } from "../scrapers/ScraperSearch";

export function CDAlbumSearch({ data, choose, close }: {
  data: WorkInput; choose: (patch: Partial<WorkInput>) => void; close: () => void;
}) {
  function releaseFields(item: ScrapeCandidate): Partial<WorkInput> {
    const tracks = item.tracks?.map(track =>
      [track.disc ? `${track.disc}.${track.number ?? ""}` : track.number, track.title, track.artist].filter(Boolean).join(" · ")).join("\n");
    const description = [item.description, tracks].filter(Boolean).join("\n\n");
    const coverUrl = externalLink(item.imageUrl);
    return {
      title: item.album || item.title,
      ...(description ? { description } : {}),
      ...(item.artist ? { credits: [...data.credits.filter(credit => credit.role !== "artist"), { role: "artist", name: item.artist }] } : {}),
      ...(coverUrl ? { coverUrl, coverImage: undefined } : {}),
    };
  }
  return <Modal title={tr("搜索专辑信息")} close={close}>
    <ScraperSearch cdAlbum preferredField="albumDetails" allowedFields={["albumDetails", "albumTracks", "artwork"]}
      initial={{ title: data.title, discToc: data.discToc, artist: data.credits.find(credit => credit.role === "artist")?.name }}
      canApply={(field, item) => field !== "artwork" || !!externalLink(item.imageUrl)} apply={async (field, _id, item, _key, discToc) => {
        const fields = field === "artwork" ? { coverUrl: externalLink(item.imageUrl), coverImage: undefined } : releaseFields(item);
        choose({ ...fields, ...(discToc ? { discToc } : {}) });
      }} applyLabel={() => tr("填入专辑")} finished={close} refresh={close} savingChanged={() => {}} />
  </Modal>;
}
