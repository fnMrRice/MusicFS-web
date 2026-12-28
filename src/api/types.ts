import type { CatalogAlbum, CatalogArtist } from "./music-catalog";
import type { CueRange } from "./cue";

export type PluginText = Record<string, string> & { common: string };
export interface DirectoryEntry { id: string; path: string }
export type PluginValue = string | number | boolean | string[] | DirectoryEntry[];
export type PermissionNode = string | { name: string; description?: PluginText; children?: PermissionNode[] };
export interface PluginSettingDeclaration {
  id: string; name: PluginText; description: PluginText;
  type: "text" | "decimal" | "number" | "option" | "selection" | "multiselection" | "directoryList";
  selections?: string[]; default: PluginValue;
}
export interface PluginIdentity {
  id: string; name: PluginText; description: PluginText; type: string[];
  execution: "sandbox" | "native"; features?: string[];
  permission: { provides: PermissionNode[]; requires: (string | { name: string; required?: boolean })[] };
  preference?: PluginSettingDeclaration[]; configuration?: PluginSettingDeclaration[];
}
export interface PluginRuntimeValues {
  execution: "sandbox" | "native"; permission: Record<string, { granted: boolean; scope?: string[] }>;
  preference: Record<string, PluginValue>; configuration: Record<string, PluginValue>;
}
export interface Ready { product: string; instanceId: string; serverVersion: string; apiVersion: string; ready: boolean }
export interface AuthSession { authenticated: true }
export interface Provider {
  id: string; name: string; capabilities: string[]; availability: string; scanState?: string;
  sourceType?: "local" | "network";
  accountState?: "notRequired" | "authorized" | "authRequired";
  plugin?: PluginIdentity;
  configuration?: { schemaRevision: string } | null;
  roots?: { id: string; name: string }[];
}
export interface DownloadVersion {
  versionId: string; quality: string; mime: string; codec: string; container: string;
  sizeBytes: number; bitrateBps?: number; downloadedAt: string;
  sampleRateHz?: number; channels?: number; bitDepth?: number; formatMeasured?: boolean;
}
export interface PlaybackOrigin {
  kind: "playlist" | "album" | "artist" | "search" | "library" | "queue" | "recommendation" | "favorites" | "recent" | "folder";
  id?: string;
  name?: string;
  query?: string;
  providerInstanceId?: string;
  platformId?: string;
}
export interface SourceTrack {
  cue?: CueRange;
  sourceTrackId: string; providerInstanceId: string; displayName: string;
  title: string | null; artists: string[] | null; durationMs: number | null;
  album?: string | null; genre?: string | null; coverObjectId?: string | null;
  onlineCoverPath?: string | null;
  /** 将规范曲目投影为播放项时保留的封面。 */
  catalogCoverPath?: string;
  albums?: CatalogAlbum[]; catalogArtists?: CatalogArtist[];
  codec: string | null; container: string | null; bitrateBps: number | null;
  sampleRateHz?: number | null;
  availability: string; assetId: string | null; recordingId?: string | null;
  asset?: { fileSizeBytes?: number | null } | null;
  manualSourceTrackId?: string | null;
  downloaded?: boolean;
  downloadVersions?: DownloadVersion[];
  versions?: SourceTrack[];
  playbackSelection?: { trackId: string; forcedSourceTrackId: string | null };
  playbackOrigin?: PlaybackOrigin;
  /** 保留本页的筛选条件，只用于本站导航。 */
  playbackOriginRoute?: string;
}
export interface TrackPage { items: SourceTrack[]; nextCursor: string | null; libraryRevision: string }
export interface OutputProfile { mime: string; codec: string | null; container: string | null; transport: string; channels?: number; layout?: string; sampleRate?: number; bitrateBps?: number | null; bitDepth?: number }
export interface Playback {
  cue?: CueRange;
  cueNext?: CueRange[];
  sourceTrackId: string;
  sessionId: string; attemptId: string; assetId: string; representationId: string;
  dspExecution: 'client';
  deliveryMode: 'direct' | 'proxy' | 'processed'; outputProfile: OutputProfile; outputProfilePending?: boolean;
  streamUrl: string; expiresAt: string; seekMode: 'byteRange' | 'timeRestart' | 'none';
  seekableRange: { startMs: number; endMs: number; growing?: boolean } | null;
  positionOriginMs: number; effectiveProcessing: unknown[];
  resumeDecision: 'continue' | 'restartRequired' | 'unavailable';
}
export interface Capabilities {
  htmlAudio: true; formats: { mime: string; canPlay: CanPlayTypeResult }[];
}
export interface Preferences { forceProcessing: boolean; gainDb?: 0; dspExecution?: 'client' }
export interface ObservedError { code: string; message: string; outputProfile?: OutputProfile }
