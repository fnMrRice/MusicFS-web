import { describe, expect, it, vi } from "vitest";
import { albumDiscError, isAlbumDiscs, type AlbumDisc } from "../../src/api/album-discs";
import { ApiClient } from "../../src/api/client";
import { WorksApi } from "../../src/api/works";
import { WorkPackagesApi, type PackageNode } from "../../src/api/work-packages";
import { nextNumber, releaseDiscs } from "../../src/features/works/cd-tracks";
import { indexRecordings } from "../../src/features/works/packages/disc-recordings";
import { packageFixture, packagePNG } from "../fixtures/work-packages";

const one = { number: 1, title: "第一曲", composer: "作者", source: "Disc 1/WAV/01.wav" };
const disc = { number: 1, tracks: [one], coverImage: `data:image/png;base64,${packagePNG.toString("base64")}` };
const second = { number: 2, tracks: [{ ...one, source: "CD 02/01.wav" }] };
const draft = { title: "两张碟", description: "", credits: [], discs: [disc, second] };

describe("CD album contracts", () => {
  it("accepts track numbers reused on a different disc and metadata without sources", () => {
    expect(isAlbumDiscs([disc, second, { number: 0, tracks: [{ ...one, source: "" }] }])).toBe(true);
    expect(isAlbumDiscs([])).toBe(true);
  });

  it("fills unused positive numbers and stops at the server disc and track limits", () => {
    expect(nextNumber([{ number: 0 }, { number: 3 }, { number: 1 }])).toBe(2);
    const many = Array.from({ length: 99 }, (_, i) => ({ number: i + 1, tracks: [] }));
    expect(isAlbumDiscs(many)).toBe(true);
    expect(isAlbumDiscs([...many, { number: 100, tracks: [] }])).toBe(false);
    const tracks = Array.from({ length: 999 }, (_, i) => ({ number: i + 1, title: "片段", composer: "" }));
    expect(isAlbumDiscs([{ number: 1, tracks }])).toBe(true);
    expect(isAlbumDiscs([{ number: 1, tracks: [...tracks, { ...tracks[0], number: 1000 }] }])).toBe(false);
  });

  it("rejects duplicate bindings and invalid numbers, fields, paths or artwork", () => {
    for (const value of [
      null, [disc, disc], [disc, { ...disc, number: 2 }], [{ ...disc, number: 1.2 }], [{ ...disc, tracks: null }],
      [{ ...disc, tracks: [one, { ...one, source: "" }] }], [{ ...disc, coverImage: null }], [{ ...disc, coverImage: "" }],
      [{ ...disc, coverImage: "data:image/svg+xml;base64,AAAA" }], [{ ...disc, coverImage: "https://invalid.example/art" }],
      [{ ...disc, tracks: [{ ...one, composer: null }] }], [{ ...disc, tracks: [{ ...one, title: " " }] }],
      [{ ...disc, tracks: [{ ...one, number: 1000 }] }], [{ ...disc, tracks: [{ ...one, number: 0 }] }],
      ...[null, ".", "/01.mp3", "C:/file", "../secret", "a\\b", "字".repeat(1400)].map(source =>
        [{ ...disc, tracks: [{ ...one, source }] }]),
    ]) expect(isAlbumDiscs(value)).toBe(false);
  });

  it("identifies the offending disc and track for duplicate or invalid relative paths", () => {
    const error = (source: string) => albumDiscError([disc, { number: 5, tracks: [{ ...one, number: 9, source }] }]);
    expect(error(one.source)).toEqual({ reason: "duplicate", disc: 5, track: 9 });
    for (const source of ["../x.wav", "a//x.wav", "a/./x.wav", "/x.wav", "字".repeat(1366)])
      expect(error(source)).toEqual({ reason: "path", disc: 5, track: 9 });
    expect(error("字".repeat(1364) + ".wav")).toBeNull();
  });

  it("checks the same schema for draft and detail and preserves explicit empty arrays in updates", async () => {
    const work = { ...draft, workId: "id", contentType: "cd_album", tags: [], externalIds: [], revision: 2,
      showInTrackList: false, createdAt: "2026-10-22", updatedAt: "2026-10-22" };
    const fetcher = vi.fn();
    for (const body of [draft, work, { ...draft, discs: null }, { ...work, discToc: "0:150" }, { ...work, discs: undefined }])
      fetcher.mockResolvedValueOnce(new Response(JSON.stringify(body)));
    const client = new ApiClient(fetcher);
    const api = new WorksApi(client);
    const inspect = () => new WorkPackagesApi(client).inspect({ providerInstanceId: "local", rootId: "root", path: ".", kind: "cd_dump" });
    expect((await inspect()).discs).toEqual(draft.discs);
    expect((await api.get("id")).discs).toEqual(draft.discs);
    await expect(inspect()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(api.get("id")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await api.update(work, { title: "新标题", description: "", showInTrackList: false, tags: [], credits: [], externalIds: [], discs: [] }, "stable-key");
    expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toMatchObject({ expectedRevision: 2, discs: [] });
  });
});

describe("CD metadata and playback", () => {
  it("merges a release by disc and number without replacing local paths, bonus tracks or artwork", () => {
    const result = releaseDiscs([{ disc: 2, number: 1, title: "新曲名" }, { number: 1, title: "未指定碟" }], draft.discs);
    expect(result).toEqual([disc, { ...second, tracks: [{ ...second.tracks[0], title: "新曲名" }] }]);
    expect(releaseDiscs([{ title: "第一曲" }, { title: "第二曲" }])).toEqual([
      { number: 0, tracks: [{ number: 1, title: "第一曲", composer: "" }, { number: 2, title: "第二曲", composer: "" }] },
    ]);
  });

  function audio(path: string): PackageNode {
    const sample = packageFixture().nodes.find(item => item.track)!;
    return { ...sample, path, name: path.split("/").at(-1)!, sourceTrackId: path,
      track: { ...sample.track!, sourceTrackId: path, container: path.split(".").at(-1)! } };
  }
  it("chooses an available encoding on the same disc without mixing bonus folders or guessing CUE segments", () => {
    const album: AlbumDisc = { ...disc, tracks: [{ number: 2, title: "整轨", composer: "" }, one] };
    const nodes = [audio("CD 2/01.wav"), audio("Bonus/CD 1/01.wav"), audio("[FLAC]/Album DISK 01/01.flac"),
      audio("Disc-1/MP3 320kbps/01.mp3"), { ...audio(one.source), track: null }];
    const { rows, formats } = indexRecordings([album, second], nodes)(album);
    expect(formats).toEqual(["FLAC", "MP3"]);
    expect(rows.map(row => row.info.number)).toEqual([1, 2]);
    expect(rows[0].choices.map(source => source.track.sourceTrackId)).toEqual([nodes[2].path, nodes[3].path]);
    expect(rows[0].choices[0].track.title).toBe(one.title);
    expect(rows[1].choices).toHaveLength(0);
  });
  it("uses only explicit paths when multiple files share a format or correspond to separate bindings", () => {
    const nodes = [audio(one.source), audio("Disc 1/01.mp3"), audio("MP3/CD 1/01.mp3")];
    expect(indexRecordings([disc], nodes)(disc).rows[0].choices.map(item => item.format)).toEqual(["WAV"]);
    const alternative = { ...one, number: 2, source: nodes[1].path };
    const album = { ...disc, tracks: [one, alternative] };
    const { rows } = indexRecordings([album], nodes.slice(0, 2))(album);
    expect(rows.map(row => row.choices.map(item => item.format))).toEqual([["WAV"], ["MP3"]]);
  });
});
