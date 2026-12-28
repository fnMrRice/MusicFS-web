import type { Work } from "../../api/works";
import { Icon } from "../../components/ui";
import { useArtworkFailure } from "../../components/use-artwork-failure";
import { externalLink } from "../scrapers/fields";

export function WorkCover({ work, icon, coverImage }: { work: Work; icon: string; coverImage?: string }) {
  const ownCover = `/api/v1/works/${encodeURIComponent(work.workId)}/cover`;
  const source = coverImage ?? (work.coverPath === ownCover ? ownCover : externalLink(work.coverPath));
  const { failed, onError } = useArtworkFailure(source);
  return <span className="work-cover" aria-hidden="true">
    {source && !failed
      ? <img key={source} src={source} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={onError} />
      : <Icon name={icon} size={40} />}
  </span>;
}
