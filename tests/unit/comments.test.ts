import { describe, expect, it, vi } from "vitest";
import { ApiClient } from "../../src/api/client";
import { CommentsApi, commentSourceKey, onlineCommentSource, searchableCommentSources, supportsComments, validDraft } from "../../src/api/comments";
import comments from "../../src/i18n/comments";
import { setLanguage, tr } from "../../src/i18n";

const source = {
  instanceId: "p1", externalId: "42", name: "源一", platform: "example",
  availability: "available", pluginId: "musicfs.plugin.source.example",
};
const avatarUrl = "/api/v1/comment-avatars/" + "a".repeat(64);
const account = { accountId: "u", revision: "rev-3", displayName: "小海", avatarUrl };
const item = {
  id: "9007199254740993", author: { name: "听众", avatarUrl }, content: "吉他真好听。",
  timeMs: 1776040200000, likeCount: 3, replyTo: { id: "15", name: "小禾", content: "喜欢这段间奏。" },
};
const page = { items: [item], total: 24, nextCursor: "next", account, canPost: true, canReply: true };
const signal = new AbortController().signal;
const endpoint = "/api/v1/online-instances/p1/tracks/42/comments";

function mock(value: unknown) {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json(value));
  return { api: new CommentsApi(new ApiClient(fetcher)), fetcher };
}

describe("Track comments", () => {
  it("offers only available unlinked search and comment sources, independent of playback and platform", () => {
    const capabilities = ["search.tracks", "comments.list"].map(name => ({ name, supported: true, reason: "" }));
    const linked = { ...source, capabilities };
    const custom = { ...linked, instanceId: "new", platform: "custom" };
    const disabled = { ...custom, instanceId: "disabled", availability: "loginRequired" };
    const noSearch = { ...custom, instanceId: "no-search", capabilities: capabilities.slice(1) };
    const noComments = { ...custom, instanceId: "no-comments", capabilities: capabilities.slice(0, 1) };
    expect(searchableCommentSources([linked], [source])).toEqual([]);
    expect(searchableCommentSources([linked, custom, disabled, noSearch, noComments], [source])).toEqual([custom]);
    expect(searchableCommentSources([custom], [])).toEqual([custom]);
    expect(onlineCommentSource(custom, { externalId: "QQ-mid-8", title: "歌", artists: [], album: "", durationMs: null, sourceUrl: "" }))
      .toMatchObject({ instanceId: "new", externalId: "QQ-mid-8", platform: "custom" });
  });

  it("distinguishes plugins, account instances and track versions independently of playback", async () => {
    const items = [source, { ...source, externalId: "43" }, { ...source, instanceId: "p2" }];
    const { api, fetcher } = mock({ items });
    expect((await api.sources("track+1", signal)).map(commentSourceKey)).toEqual(["p1:42", "p1:43", "p2:42"]);
    expect(fetcher.mock.calls[0][0]).toBe("/api/v1/source-tracks/track%2B1/comment-sources");
    expect(supportsComments({ ...source, capabilities: [{ name: "comments.list", supported: true, reason: "" }] })).toBe(true);
    expect(supportsComments({ ...source, capabilities: [{ name: "comments.list", supported: false, reason: "" }] })).toBe(false);
    await expect(mock({ items: [source, source] }).api.sources("t", signal)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("loads sorted, paginated threads without losing long IDs or reply context", async () => {
    const { api, fetcher } = mock(page);
    expect(await api.list(source, "hot", null, signal)).toEqual(page);
    expect(await api.list(source, "latest", "cursor#1+", signal)).toEqual(page);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      endpoint + "?sort=hot&limit=20", endpoint + "?sort=latest&limit=20&cursor=cursor%231%2B",
    ]);
    const readOnly = { items: [], total: 0, canPost: false, canReply: false };
    expect(await mock(readOnly).api.list(source, "hot", null, signal)).toEqual(readOnly);
  });

  it("rejects untrusted avatar links, malformed pages, and write access without identity", async () => {
    for (const invalid of [
      { items: [{ ...item, author: { name: "X", avatarUrl: "https://images.invalid/x" } }] },
      { account: { ...account, avatarUrl: avatarUrl + "?debug=1" } },
      { account: undefined }, { account: { ...account, revision: "" } },
      { items: [] }, { items: [item, item] }, { items: [{ ...item, id: 17 }] },
      { items: [{ ...item, replyTo: { name: "?", content: "?" } }] },
    ]) {
      await expect(mock({ ...page, ...invalid }).api.list(source, "hot", null, signal))
        .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    }
  });

  it("posts exactly once with the displayed account and original reply ID", async () => {
    const { api, fetcher } = mock({});
    const body = { accountId: "u", accountRevision: "rev-3", content: "你好" };
    await api.send(source, account, body.content, undefined, signal);
    await api.send(source, account, body.content, item.id, signal);
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method, JSON.parse(String(init?.body))])).toEqual([
      [endpoint, "POST", body],
      [endpoint, "POST", { ...body, replyTo: item.id }],
    ]);
    fetcher.mockRejectedValueOnce(new Error("Connection dropped"));
    await expect(api.send(source, account, "内容", item.id, signal)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("counts Unicode code points, permits line breaks and never turns a missing reply into a post", async () => {
    expect(validDraft("🎧".repeat(140))).toBe(true);
    expect(validDraft("🎧".repeat(141))).toBe(false);
    expect(validDraft("一\n二")).toBe(true);
    expect(validDraft("一\t二")).toBe(false);
    expect(validDraft(" \n ")).toBe(false);
    const { api, fetcher } = mock({});
    await expect(api.send(source, account, "回复", "", signal)).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("registers translations for every locale", () => {
    try {
      for (const [i, language] of (["en", "zh-TW", "ja"] as const).entries()) {
        setLanguage(language);
        for (const [key, values] of Object.entries(comments)) {
          expect(tr(key)).toEqual(values[i]);
          expect(tr(key).match(/\{\d+\}/g)).toEqual(key.match(/\{\d+\}/g));
        }
      }
    } finally { setLanguage("browser"); }
  });
});
