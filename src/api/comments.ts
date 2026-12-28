import { ApiClient, ApiError } from "./client";
import type { OnlineInstance, OnlineTrack } from "./content";

export type CommentSort = "hot" | "latest";
export interface CommentSource {
  instanceId: string;
  externalId: string;
  platform: string;
  pluginId: string;
  name: string;
  availability: string;
}
export type CommentTarget = "playing" | { source: CommentSource; track: OnlineTrack };
export interface CommentAccount {
  accountId: string;
  revision: string;
  displayName: string;
  avatarUrl?: string;
}
export interface TrackComment {
  id: string;
  author: { name: string; avatarUrl?: string };
  content: string;
  timeMs: number;
  likeCount: number;
  replyTo?: { id: string; name: string; content: string };
}
export interface CommentPage {
  items: TrackComment[];
  total: number;
  nextCursor?: string;
  account?: CommentAccount;
  canPost: boolean;
  canReply: boolean;
}

export function supportsComments(source: OnlineInstance) {
  return source.capabilities.some(cap => cap.name === "comments.list" && cap.supported);
}

export function searchableCommentSources(instances: OnlineInstance[], linked: CommentSource[]) {
  const linkedIds = new Set(linked.map(source => source.instanceId));
  return instances.filter(instance => instance.availability === "available" && !linkedIds.has(instance.instanceId) &&
    supportsComments(instance) && instance.capabilities.some(cap => cap.name === "search.tracks" && cap.supported));
}

export function onlineCommentSource(instance: OnlineInstance, track: OnlineTrack): CommentSource {
  return { instanceId: instance.instanceId, externalId: track.externalId, name: instance.name, platform: instance.platform,
    pluginId: instance.plugin?.id ?? instance.platform, availability: instance.availability };
}

export const commentLimit = 140;
export function validDraft(value: string) {
  return !!value.trim() && !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u.test(value) &&
    Array.from(value).length <= commentLimit;
}

export const commentSourceKey = (source: CommentSource) => `${source.instanceId}:${source.externalId}`;
const path = (source: CommentSource) =>
  `/online-instances/${encodeURIComponent(source.instanceId)}/tracks/${encodeURIComponent(source.externalId)}/comments`;
const text = (v: unknown): v is string => typeof v === "string";
const id = (v: unknown): v is string => text(v) && !!v.trim();
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
// 仅加载服务端缓存的头像，评论内容与头像地址都不作为外部链接使用。
const avatar = (v: unknown) => v === undefined || (text(v) && /^\/api\/v1\/comment-avatars\/[0-9a-f]{64}$/.test(v));
const source = (v: unknown): v is CommentSource => record(v) && id(v.instanceId) && id(v.externalId) &&
  id(v.platform) && id(v.pluginId) && text(v.name) && text(v.availability) &&
  ["available", "loginRequired", "offline"].includes(v.availability);
const account = (v: unknown): v is CommentAccount => record(v) && id(v.accountId) && id(v.revision) &&
  id(v.displayName) && avatar(v.avatarUrl);
const comment = (v: unknown): v is TrackComment => record(v) && id(v.id) && record(v.author) &&
  id(v.author.name) && avatar(v.author.avatarUrl) && id(v.content) && count(v.timeMs) && v.timeMs > 0 && v.timeMs <= 253402300799999 &&
  count(v.likeCount) && (v.replyTo === undefined || (record(v.replyTo) && id(v.replyTo.id) && v.replyTo.id !== v.id &&
    id(v.replyTo.name) && id(v.replyTo.content)));
const page = (v: unknown): v is CommentPage => record(v) && Array.isArray(v.items) && v.items.length <= 20 && v.items.every(comment) &&
  new Set(v.items.map(item => item.id)).size === v.items.length &&
  count(v.total) && (v.nextCursor === undefined || (v.items.length > 0 && id(v.nextCursor) && v.nextCursor.length <= 2048)) &&
  typeof v.canPost === "boolean" && typeof v.canReply === "boolean" &&
  (v.account === undefined ? !v.canPost && !v.canReply : account(v.account));

export class CommentsApi {
  constructor(private client: ApiClient) {}

  async sources(sourceTrackId: string, signal: AbortSignal): Promise<CommentSource[]> {
    const data = await this.client.request<unknown>(`/source-tracks/${encodeURIComponent(sourceTrackId)}/comment-sources`, { signal });
    if (!record(data) || !Array.isArray(data.items) || !data.items.every(source) ||
        new Set(data.items.map(commentSourceKey)).size !== data.items.length)
      throw new ApiError("INVALID_RESPONSE", "Invalid comment sources");
    return data.items;
  }

  async list(target: CommentSource, sort: CommentSort, cursor: string | null, signal: AbortSignal): Promise<CommentPage> {
    const query = new URLSearchParams({ sort, limit: "20" });
    if (cursor) query.set("cursor", cursor);
    const data = await this.client.request<unknown>(`${path(target)}?${query}`, { signal });
    if (!page(data)) throw new ApiError("INVALID_RESPONSE", "Invalid comments");
    return data;
  }

  async send(target: CommentSource, author: CommentAccount, content: string, replyTo: string | undefined, signal: AbortSignal) {
    if (!validDraft(content) || !account(author) || (replyTo !== undefined && !id(replyTo)))
      throw new ApiError("INVALID_ARGUMENT", "Invalid comment submission");
    // 公开评论超时后可能已发布，不能自动重发。
    const data = await this.client.request<unknown>(path(target), {
      method: "POST", signal,
      body: { accountId: author.accountId, accountRevision: author.revision, content, replyTo },
    });
    if (!record(data) || (data.id !== undefined && !id(data.id)))
      throw new ApiError("INVALID_RESPONSE", "Invalid comment receipt");
  }
}
