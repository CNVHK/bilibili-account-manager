(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BiliTaskSafety = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STORAGE_KEY = "taskSafety.settings.v1";
  const DEFAULTS = Object.freeze({ profile: "balanced", cooldownMinutes: 2 });
  const PROFILES = Object.freeze({
    fast: Object.freeze({ label: "极速", baseDelay: 1200, jitter: 0.25, restEvery: 25, restDuration: 5000 }),
    balanced: Object.freeze({ label: "均衡", baseDelay: 1800, jitter: 0.25, restEvery: 20, restDuration: 8000 }),
    conservative: Object.freeze({ label: "稳健", baseDelay: 3000, jitter: 0.35, restEvery: 12, restDuration: 15000 })
  });
  const LOOKUP_PROFILES = Object.freeze({
    fast: Object.freeze({ baseDelay: 220, jitter: 0.35, restEvery: 120, restDuration: 3000 }),
    balanced: Object.freeze({ baseDelay: 320, jitter: 0.35, restEvery: 100, restDuration: 5000 }),
    conservative: Object.freeze({ baseDelay: 550, jitter: 0.4, restEvery: 60, restDuration: 8000 })
  });
  const LOOKUP_PROFILE = LOOKUP_PROFILES.balanced;

  function normalizeSettings(value) {
    const source = value && typeof value === "object" ? value : {};
    const validCooldowns = [0, 1, 2, 5, 10, 20, 30, 60];
    const parsedCd = Number(source.cooldownMinutes);
    return {
      profile: PROFILES[source.profile] ? source.profile : DEFAULTS.profile,
      cooldownMinutes: source.cooldownMinutes !== undefined && validCooldowns.includes(parsedCd) ? parsedCd : DEFAULTS.cooldownMinutes
    };
  }

  function errorCode(error) {
    const direct = Number(error?.code);
    if (Number.isFinite(direct)) return direct;
    const match = String(error?.message || error || "").match(/(?:HTTP|code\s*[=:]?)\s*(-?\d{3,})/i);
    return match ? Number(match[1]) : null;
  }

  function isRiskError(error) {
    const code = errorCode(error);
    return [-352, -412, 412, 429].includes(code) || /风控|频繁|频率|请求过快|稍后再试|访问被拒绝/i.test(String(error?.message || error || ""));
  }

  function riskPauseMessage(error) {
    if (!isRiskError(error)) return String(error?.message || error || "扫描请求失败");
    if (error?.operation === "relation-stat") return "B站限制了连续资料读取，已保留当前成果并在断点暂停";
    if (error?.operation === "relations-page") return "B站限制了关系列表读取，已保留当前成果并在断点暂停";
    if (error?.operation === "account-activity") return "B站限制了投稿记录读取，已保留当前成果并在断点暂停";
    return "B站限制了连续请求，已保留当前成果并在断点暂停";
  }

  function nextDelay(settings, completedCount, randomValue = Math.random()) {
    const normalized = normalizeSettings(settings);
    const profile = PROFILES[normalized.profile];
    const random = Math.min(1, Math.max(0, Number(randomValue) || 0));
    const jittered = Math.round(profile.baseDelay * (1 - profile.jitter + random * profile.jitter * 2));
    const rest = completedCount > 0 && completedCount % profile.restEvery === 0 ? profile.restDuration : 0;
    return { delay: jittered + rest, requestDelay: jittered, rest, profile: normalized.profile };
  }

  function nextLookupDelay(completedCount, randomValue = Math.random(), weight = 1, profileName = "balanced") {
    const profile = LOOKUP_PROFILES[profileName] || LOOKUP_PROFILES.balanced;
    const random = Math.min(1, Math.max(0, Number(randomValue) || 0));
    const safeWeight = Math.max(1, Math.min(3, Number(weight) || 1));
    const jittered = Math.round(profile.baseDelay * safeWeight * (1 - profile.jitter + random * profile.jitter * 2));
    const rest = completedCount > 0 && completedCount % profile.restEvery === 0 ? profile.restDuration : 0;
    return { delay: jittered + rest, requestDelay: jittered, rest, weight: safeWeight };
  }

  function pruneCache(cache, ttlMilliseconds, now = Date.now(), limit = 10000) {
    const ttl = Math.max(0, Number(ttlMilliseconds) || 0);
    const entries = Object.entries(cache && typeof cache === "object" ? cache : {})
      .filter(([, value]) => value && typeof value === "object" && now - Number(value.fetchedAt || 0) <= ttl)
      .sort((a, b) => Number(b[1].fetchedAt || 0) - Number(a[1].fetchedAt || 0))
      .slice(0, Math.max(1, Number(limit) || 10000));
    return Object.fromEntries(entries);
  }

  function createCooldown(settings, reason, now = Date.now()) {
    const normalized = normalizeSettings(settings);
    return {
      reason: String(reason || "检测到平台频控"),
      startedAt: now,
      until: now + normalized.cooldownMinutes * 60 * 1000
    };
  }

  function remainingCooldown(cooldown, now = Date.now()) {
    return Math.max(0, Number(cooldown?.until || 0) - now);
  }

  function formatDuration(milliseconds) {
    const seconds = Math.max(0, Math.ceil(Number(milliseconds || 0) / 1000));
    if (seconds < 60) return `${seconds} 秒`;
    const minutes = Math.ceil(seconds / 60);
    return `${minutes} 分钟`;
  }

  function taskSummary(items, statusField = "status") {
    const result = { total: 0, completed: 0, failed: 0, pending: 0 };
    for (const item of Array.isArray(items) ? items : []) {
      result.total += 1;
      const status = String(item?.[statusField] || "").toLowerCase();
      if (/verified|completed|deleted|rolledback|已验证生效|完成|已删除|已回退/.test(status)) result.completed += 1;
      else if (/failed|失败|未生效/.test(status)) result.failed += 1;
      else result.pending += 1;
    }
    return result;
  }

  function sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(milliseconds) || 0)));
  }

  return { STORAGE_KEY, DEFAULTS, PROFILES, LOOKUP_PROFILE, LOOKUP_PROFILES, normalizeSettings, errorCode, isRiskError, riskPauseMessage, nextDelay, nextLookupDelay, pruneCache, createCooldown, remainingCooldown, formatDuration, taskSummary, sleep };
});
