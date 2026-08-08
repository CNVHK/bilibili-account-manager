(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BiliTaskSafety = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STORAGE_KEY = "taskSafety.settings.v1";
  const DEFAULTS = Object.freeze({ profile: "balanced", cooldownMinutes: 20 });
  const PROFILES = Object.freeze({
    conservative: Object.freeze({ label: "稳健", baseDelay: 3200, jitter: 0.35, restEvery: 12, restDuration: 20000 }),
    balanced: Object.freeze({ label: "均衡", baseDelay: 2000, jitter: 0.25, restEvery: 20, restDuration: 12000 })
  });

  function normalizeSettings(value) {
    const source = value && typeof value === "object" ? value : {};
    return {
      profile: PROFILES[source.profile] ? source.profile : DEFAULTS.profile,
      cooldownMinutes: [10, 20, 30, 60].includes(Number(source.cooldownMinutes)) ? Number(source.cooldownMinutes) : DEFAULTS.cooldownMinutes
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

  function nextDelay(settings, completedCount, randomValue = Math.random()) {
    const normalized = normalizeSettings(settings);
    const profile = PROFILES[normalized.profile];
    const random = Math.min(1, Math.max(0, Number(randomValue) || 0));
    const jittered = Math.round(profile.baseDelay * (1 - profile.jitter + random * profile.jitter * 2));
    const rest = completedCount > 0 && completedCount % profile.restEvery === 0 ? profile.restDuration : 0;
    return { delay: jittered + rest, requestDelay: jittered, rest, profile: normalized.profile };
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
      if (/verified|completed|已验证生效|完成/.test(status)) result.completed += 1;
      else if (/failed|失败|未生效/.test(status)) result.failed += 1;
      else result.pending += 1;
    }
    return result;
  }

  function sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(milliseconds) || 0)));
  }

  return { STORAGE_KEY, DEFAULTS, PROFILES, normalizeSettings, errorCode, isRiskError, nextDelay, createCooldown, remainingCooldown, formatDuration, taskSummary, sleep };
});
