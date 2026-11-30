import { Fragment } from "react";
import { Link } from "react-router-dom";
import type { CatalogAlbum, CatalogArtist, TrackItem } from "../../api/music-catalog";

type Credit = CatalogArtist | CatalogAlbum | string;

export function CreditCell({ category, credits, provider }: { category: "歌手" | "专辑"; credits?: Credit[]; provider?: string }) {
  if (!credits?.length) return <td>—</td>;
  return <td><span className="track-credits">{credits.map((credit, index) => {
    const name = typeof credit === "string" ? credit : credit.name;
    const params = new URLSearchParams({ category });
    if (typeof credit === "string") params.set("categoryQuery", name);
    else params.set("categoryId", "artistId" in credit ? credit.artistId : credit.albumId);
    if (provider && provider !== "all") params.set("source", provider);
    return <Fragment key={index}>
      {index > 0 && " / "}
      <Link to={{ pathname: "/library", search: params.toString() }}>{name}</Link>
    </Fragment>;
  })}</span></td>;
}

export function TrackCredits({ track, libraryProvider }: { track: TrackItem; libraryProvider?: string }) {
  const catalog = "trackId" in track;
  return <>
    <CreditCell category="歌手" credits={catalog ? track.artists : track.catalogArtists?.length ? track.catalogArtists : track.artists ?? []} provider={libraryProvider} />
    <CreditCell category="专辑" credits={track.albums?.length ? track.albums : !catalog && track.album ? [track.album] : []} provider={libraryProvider} />
  </>;
}
