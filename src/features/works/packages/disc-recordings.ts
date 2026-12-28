import type { AlbumDisc } from "../../../api/album-discs";
import { cueDuration } from "../../../api/cue";
import type { PackageNode } from "../../../api/work-packages";
import { fileFormat } from "./tree";

// 与 Server 的 discNumber 和 editionKey 保持一致。保留特典、混音等非编码目录。
const discFolder = /(?:disc|disk|cd)[ _.-]*0*([1-9][0-9]{0,2})[\]) ]*$/i;
const encodingFolder = /^\[?(?:flac|wav|mp3|m4a|alac|aac|ogg|opus|ape|aiff|wv)(?:[ _-]+[0-9.]+(?:kbps|khz|bit))*\]?$/i;
const preference = ["FLAC", "WAV", "ALAC", "AIFF", "APE", "WV", "M4A", "OPUS", "OGG", "AAC", "MP3"];
const rank = (format: string) => preference.indexOf(format) < 0 ? preference.length : preference.indexOf(format);
const format = (node: PackageNode) => fileFormat(node)?.toUpperCase() ?? node.name.split(".").at(-1)!.toUpperCase();

function edition(path: string) {
  const parts = path.split("/");
  const name = parts.pop()!.replace(/\.[^.]*$/, "");
  let number = 0;
  const directories = parts.filter(part => {
    const match = discFolder.exec(part);
    if (match) number = Number(match[1]);
    return !match && !encodingFolder.test(part);
  });
  return `${number}/${[...directories, name].join("/").toLowerCase()}`;
}

// 每次切换副本才重新建立索引。一个编码有多个同名文件，或多条曲目明确绑定了各自版本时，只认原路径。
export function indexRecordings(discs: AlbumDisc[], nodes: PackageNode[]) {
  const exact = new Map<string, PackageNode>();
  const versions = new Map<string, Map<string, PackageNode | null>>();
  const bindings = new Map<string, string | null>();
  for (const disc of discs) for (const { source } of disc.tracks) if (source) {
    const key = edition(source);
    // 同一整轨的多个区间共用一个来源，只有不同路径才会引起编码选择歧义。
    bindings.set(key, !bindings.has(key) || bindings.get(key) === source ? source : null);
  }
  for (const node of nodes) {
    if (node.kind !== "audio") continue;
    const key = edition(node.path);
    const files = versions.get(key) ?? new Map<string, PackageNode | null>();
    const encoding = format(node);
    files.set(encoding, files.has(encoding) ? null : node);
    versions.set(key, files);
    exact.set(node.path, node);
  }
  return (disc: AlbumDisc) => {
    const formats = new Set<string>();
    const rows = [...disc.tracks].sort((a, b) => a.number - b.number).map(info => {
      const files: PackageNode[] = [];
      if (info.source) {
        const key = edition(info.source);
        const bound = exact.get(info.source);
        if (bound) files.push(bound);
        if (bindings.get(key) === info.source) {
          for (const file of versions.get(key)?.values() ?? []) if (file && file !== bound) files.push(file);
        }
      }
      const choices = files.flatMap(node => node.track?.availability === "available" &&
        node.sourceTrackId && node.track.sourceTrackId === node.sourceTrackId
        ? [{ format: format(node), track: { ...node.track, title: info.title, cue: info.cue,
          durationMs: cueDuration(info.cue, node.track.durationMs) } }] : []);
      choices.sort((a, b) => rank(a.format) - rank(b.format));
      if (choices.length > 1) choices.forEach(item => formats.add(item.format));
      return { info, choices };
    });
    return { rows, formats: [...formats].sort((a, b) => rank(a) - rank(b)) };
  };
}
