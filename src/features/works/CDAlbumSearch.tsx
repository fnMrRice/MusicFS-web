import type { ScrapeCandidate } from "../../api/scrapers";
import type { WorkInput } from "../../api/works";
import { Modal } from "../../components/Modal";
import { tr } from "../../i18n";
import { externalLink } from "../scrapers/fields";
import { ScraperSearch } from "../scrapers/ScraperSearch";
import { releaseDiscs } from "./cd-tracks";

export function CDAlbumSearch({ data, local, choose, close }: {
  data: WorkInput; local: boolean; choose: (patch: Partial<WorkInput>) => void; close: () => void;
}) {
  function releaseFields(item: ScrapeCandidate): Partial<WorkInput> {
    const coverUrl = externalLink(item.imageUrl);
    return {
      title: item.album || item.title,
      ...(item.description ? { description: item.description } : {}),
      ...(item.tracks?.length ? { discs: releaseDiscs(item.tracks, local ? data.discs : undefined) } : {}),
      ...(item.artist ? { credits: [...data.credits.filter(credit => credit.role !== "artist"), { role: "artist", name: item.artist }] } : {}),
      ...(coverUrl ? { coverUrl, coverImage: undefined } : {}),
    };
  }
  return <Modal title={tr("搜索专辑信息")} close={close}>
    <ScraperSearch cdAlbum preferredField="albumDetails" allowedFields={["albumDetails", "albumTracks", "artwork"]}
      initial={{ title: data.title, discToc: data.discToc, artist: data.credits.find(credit => credit.role === "artist")?.name }}
      canApply={(field, item) => field !== "artwork" || !!externalLink(item.imageUrl)} apply={async (field, _id, item, _key, discToc) => {
        const fields: Partial<WorkInput> = field === "artwork" ? { coverUrl: externalLink(item.imageUrl), coverImage: undefined } : releaseFields(item);
        const multi = (fields.discs ?? data.discs ?? []).length > 1;
        choose({ ...fields, discToc: multi ? undefined : discToc || data.discToc });
      }} applyLabel={() => tr("填入专辑")} finished={close} refresh={close} savingChanged={() => {}} />
  </Modal>;
}
