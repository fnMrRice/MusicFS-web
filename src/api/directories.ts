import type { PluginRuntimeValues } from "./types";
import { ApiClient, ApiError } from "./client";
import type { PluginIdentity } from "./types";

export interface MusicRoot { id: string; name: string; path?: string; importDefaults?: ImportDefaults }
export interface RootStatistic { rootId: string; trackCount: number; sizeBytes: number }
export interface ImportDefaults {
  recursive: boolean;
  maxDepth: number;
  importLyrics: boolean;
  importArtwork?: boolean;
  excludePatterns: string[];
  skipHidden: boolean;
  respectNoMedia: boolean;
}
export interface DirectoryItem { name: string; path: string; available: boolean; configuredRootId: string | null }
export interface DirectoryPage {
  revision: string;
  path: string | null;
  parentPath: string | null;
  configuredRootId: string | null;
  items: DirectoryItem[];
  nextCursor: string | null;
}
export interface LocalConfiguration {
  revision: string;
  roots: { id: string; name: string; pathConfigured: boolean; importDefaults: ImportDefaults }[];
  importOptions?: { importDefaults: ImportDefaults; schemaRevision: string };
}
export interface PluginOperation {
  affectedPlugins?: string[];
  restartRequired?: boolean;
  operationId: string;
  status: "applying" | "draining" | "succeeded" | "failed" | "superseded";
  errorCode: string | null;
}
export interface ManagedInstance {
  runtime?: PluginRuntimeValues;
  role?: string;
  capabilities?: string[];
  instanceId: string;
  name: string;
  runtimeState: string;
  reason: string | null;
  accountName?: string;
}
export interface PluginDisplayCount {
  value: number;
  unit: string;
  localizedUnits: Record<string, string>;
}
export type PluginStorage = {
  backend: string;
  mode: "builtin" | "process";
  configurationError?: "INVALID_CONFIGURATION";
} & (
  | { selected: true; runtimeState: "ready" | "unavailable" | "unknown" }
  | { selected: false; runtimeState: "idle" }
);
export interface ManagedPlugin {
  role?: string;
  pluginId: string;
  plugin: PluginIdentity;
  version: string;
  displayCount?: PluginDisplayCount;
  supportsMultipleInstances: boolean;
  instances: ManagedInstance[];
  required?: boolean;
  stateMutable?: boolean;
  storage?: PluginStorage;
  execution?: "sandbox" | "native";
  runtime?: PluginRuntimeValues;
  missingPermissions?: { permission: string; providers: string[] }[];
  configuredEnabled?: boolean;
  builtin?: { configured: boolean; capabilities: string[]; locationIds?: string[] };
  settingsAvailable?: boolean;
}
export interface PluginSnapshot {
  revision?: string;
  writable?: boolean;
  restartRequired?: boolean;
  items: ManagedPlugin[];
}

export class DirectoriesApi {
  constructor(private client: ApiClient, private instanceId: string) {}
  private get path() {
    return `/admin/plugin-instances/${encodeURIComponent(this.instanceId)}`;
  }
  configuration(signal?: AbortSignal) {
    return this.client.request<LocalConfiguration>(`${this.path}/configuration`, { signal });
  }
  async rootStatistics(signal?: AbortSignal): Promise<RootStatistic[]> {
    const result = await this.client.request<{ roots: RootStatistic[] }>(
      `/provider-instances/${encodeURIComponent(this.instanceId)}/root-statistics`, { signal },
    );
    const seen = new Set<string>();
    if (!result || !Array.isArray(result.roots) || result.roots.some((root) => {
      if (!root || typeof root.rootId !== "string" || !root.rootId || seen.has(root.rootId)
        || !Number.isSafeInteger(root.trackCount) || root.trackCount < 0
        || !Number.isSafeInteger(root.sizeBytes) || root.sizeBytes < 0) return true;
      seen.add(root.rootId);
      return false;
    })) throw new ApiError("INVALID_RESPONSE", "Invalid root statistics");
    return result.roots;
  }
  browse(path: string | null, cursor: string | null, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (path !== null) query.set("path", path);
    if (cursor !== null) query.set("cursor", cursor);
    return this.client.request<DirectoryPage>(`${this.path}/directories?${query}`, { signal });
  }
  save(musicRoots: MusicRoot[], importDefaults: ImportDefaults, revision: string, key: string, signal?: AbortSignal) {
    // 有效配置省略布尔字段表示关闭，完整保存时显式传 false，避免再次套用导入默认值。
    const options = (value: ImportDefaults) => ({ ...value, importArtwork: value.importArtwork === true });
    return this.client.request<PluginOperation>(`${this.path}/configuration`, {
      method: "PUT", body: {
        musicRoots: musicRoots.map((root) => root.importDefaults ? { ...root, importDefaults: options(root.importDefaults) } : root),
        importDefaults: options(importDefaults),
      }, ifMatch: revision, idempotencyKey: key, signal,
    });
  }
  operation(id: string, signal?: AbortSignal) {
    return this.client.request<PluginOperation>(`/admin/plugin-operations/${encodeURIComponent(id)}`, { signal });
  }
}
