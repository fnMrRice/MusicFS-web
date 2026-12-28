/** 每秒 75 帧，按 [startFrames, endFrames) 播放，省略终点表示直到文件末尾。 */
export interface CueRange { startFrames: number; endFrames?: number }
export const MAX_CUE_FRAMES = 24 * 60 * 60 * 75;
export const MAX_CUE_NEXT = 998;

export function isCueRange(value: unknown): value is CueRange {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const { startFrames, endFrames } = value as Partial<CueRange>;
  return typeof startFrames === "number" && Number.isSafeInteger(startFrames) && startFrames >= 0 && startFrames < MAX_CUE_FRAMES &&
    (endFrames === undefined || Number.isSafeInteger(endFrames) && startFrames < endFrames && endFrames <= MAX_CUE_FRAMES);
}

export function sameCue(a?: CueRange, b?: CueRange) {
  return a?.startFrames === b?.startFrames && a?.endFrames === b?.endFrames;
}

export function isCueNext(first: CueRange | undefined, value: unknown): value is CueRange[] {
  if (!isCueRange(first) || !Array.isArray(value) || !value.length || value.length > MAX_CUE_NEXT) return false;
  let start = first.endFrames;
  for (const cue of value) {
    if (!isCueRange(cue) || start !== cue.startFrames) return false;
    start = cue.endFrames;
  }
  return true;
}

export const frameMs = (frames: number) => frames * 1000 / 75;

/** 播放前按 CUE 估算，播放后以服务端的实际可定位区间为准。 */
export function cueDuration(cue: CueRange | undefined, fileMs: number | null) {
  if (!cue) return fileMs;
  if (cue.endFrames !== undefined) return Math.ceil(frameMs(cue.endFrames - cue.startFrames));
  return fileMs === null ? null : Math.max(0, Math.ceil(fileMs - frameMs(cue.startFrames)));
}
