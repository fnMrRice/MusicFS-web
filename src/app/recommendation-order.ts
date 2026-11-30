import { storedPreference } from "./stored-preference";
export interface RecommendationLayout {
  recommendationOrder: string[];
  collapsedRecommendations: string[];
}

export function orderRecommendationSources<T extends { instanceId: string }>(sources: readonly T[], order: readonly string[]): T[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  // 稳定排序让尚未设置顺序的新来源排在末尾，并保留它们在服务端的相对顺序。
  return [...sources].sort((a, b) => (rank.get(a.instanceId) ?? order.length) - (rank.get(b.instanceId) ?? order.length));
}

// localStorage 已按站点隔离，服务重启后仍使用同一份偏好。
function storageKey(field: keyof RecommendationLayout) {
  return `musicfs:recommendations:${field}`;
}

function readIds(field: keyof RecommendationLayout): string[] {
  try {
    const ids: unknown = JSON.parse(storedPreference(storageKey(field), `musicfs:recommendations:admin:${field}`) ?? "[]");
    if (Array.isArray(ids)) return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
  } catch { /* 浏览器存储不可用时使用默认布局。 */ }
  return [];
}

export function loadRecommendationLayout(): RecommendationLayout {
  return {
    recommendationOrder: readIds("recommendationOrder"),
    collapsedRecommendations: readIds("collapsedRecommendations"),
  };
}

export function saveRecommendationLayout(patch: Partial<RecommendationLayout>): void {
  try {
    for (const field of ["recommendationOrder", "collapsedRecommendations"] as const) {
      if (patch[field] !== undefined) localStorage.setItem(storageKey(field), JSON.stringify(patch[field]));
    }
  } catch { /* 本次修改仍在当前页面生效。 */ }
}
