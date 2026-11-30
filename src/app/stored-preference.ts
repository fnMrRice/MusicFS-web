/** 只从当前服务旧版登录入口使用的 admin 键迁移，不枚举其他实例或账号。 */
export function storedPreference(key: string, previousKey: string): string | null {
  const current = localStorage.getItem(key);
  if (current !== null) return current;
  const previous = localStorage.getItem(previousKey);
  if (previous !== null) {
    try { localStorage.setItem(key, previous); } catch { /* 空间不足时仍可读取旧值。 */ }
  }
  return previous;
}
