const CHANNEL = "bili-account-manager";
const BILI_ORIGINS = [
  "https://bilibili.com/*",
  "https://api.bilibili.com/*",
  "https://www.bilibili.com/*",
  "https://space.bilibili.com/*"
];
const STORAGE_KEYS = {
  settings: "settings.v1",
  logs: "logs.v1",
  snapshots: "snapshots.v1"
};

const DEFAULT_SETTINGS = {
  settingsVersion: 3,
  scanLimit: "500",
  customLimit: 1000,
  skipCount: 0,
  delay: 1600,
  preset: "smallCreator",
  matchMode: "all",
  whitelist: "",
  unknownPolicy: "exclude",
  followersRule: true,
  followerMin: 0,
  followerMax: 1000,
  includeKeywords: "",
  excludeKeywords: "",
  officialFilter: "any",
  mutualFilter: "any",
  specialFilter: "any",
  tagFilter: "",
  riskThreshold: 3,
  riskKeywords: "bili_,加微信,微信,wx,qq,电报,telegram,tg,资源,福利,同城,上门,广告,推广,兼职,看片,片源",
  riskDefaultAvatar: true,
  riskBlankSign: true,
  riskContact: true,
  riskVerifiedDiscount: true,
  detailLookup: false,
  inactiveDays: 0,
  neverPosted: false,
  recentWindow: 90,
  recentPostMax: -1,
  ratioMin: 0,
  abnormalOnly: false
};

const state = {
  tab: "following",
  session: null,
  items: [],
  scannedCount: 0,
  totalCount: 0,
  running: false,
  stopRequested: false,
  logs: [],
  settings: { ...DEFAULT_SETTINGS },
  progress: {
    startedAt: null,
    target: null,
    batch: 0,
    enriched: 0,
    failed: 0,
    currentAccount: "",
    stage: "等待开始"
  },
  progressTimer: null
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const elements = {
  connectionDot: $("#connectionDot"),
  connectionText: $("#connectionText"),
  sessionText: $("#sessionText"),
  sessionAvatar: $("#sessionAvatar"),
  reconnectBtn: $("#reconnectBtn"),
  openBiliBtn: $("#openBiliBtn"),
  tabs: $$(".tab"),
  workspacePanel: $("#workspacePanel"),
  logsPanel: $("#logsPanel"),
  modeTitle: $("#modeTitle"),
  followingFilters: $("#followingFilters"),
  fanFilters: $("#fanFilters"),
  followingAdvancedFilters: $("#followingAdvancedFilters"),
  fanAdvancedFilters: $("#fanAdvancedFilters"),
  advancedFilters: $("#advancedFilters"),
  fanActionWrap: $("#fanActionWrap"),
  metricHeader: $("#metricHeader"),
  scanLimitSelect: $("#scanLimitSelect"),
  customLimitWrap: $("#customLimitWrap"),
  customLimitInput: $("#customLimitInput"),
  skipCountInput: $("#skipCountInput"),
  delayInput: $("#delayInput"),
  presetSelect: $("#presetSelect"),
  matchModeSelect: $("#matchModeSelect"),
  whitelistInput: $("#whitelistInput"),
  unknownPolicySelect: $("#unknownPolicySelect"),
  followersRuleInput: $("#followersRuleInput"),
  followerMinInput: $("#followerMinInput"),
  followerMaxInput: $("#followerMaxInput"),
  includeKeywordsInput: $("#includeKeywordsInput"),
  excludeKeywordsInput: $("#excludeKeywordsInput"),
  officialFilterSelect: $("#officialFilterSelect"),
  mutualFilterSelect: $("#mutualFilterSelect"),
  specialFilterSelect: $("#specialFilterSelect"),
  tagFilterInput: $("#tagFilterInput"),
  riskThresholdInput: $("#riskThresholdInput"),
  riskKeywordsInput: $("#riskKeywordsInput"),
  riskDefaultAvatarInput: $("#riskDefaultAvatarInput"),
  riskBlankSignInput: $("#riskBlankSignInput"),
  riskContactInput: $("#riskContactInput"),
  riskVerifiedDiscountInput: $("#riskVerifiedDiscountInput"),
  detailLookupInput: $("#detailLookupInput"),
  inactiveDaysInput: $("#inactiveDaysInput"),
  neverPostedInput: $("#neverPostedInput"),
  recentWindowInput: $("#recentWindowInput"),
  recentPostMaxInput: $("#recentPostMaxInput"),
  ratioMinInput: $("#ratioMinInput"),
  abnormalOnlyInput: $("#abnormalOnlyInput"),
  fanActionSelect: $("#fanActionSelect"),
  scanBtn: $("#scanBtn"),
  stopBtn: $("#stopBtn"),
  resultTitle: $("#resultTitle"),
  resultSummary: $("#resultSummary"),
  progressWrap: $("#progressWrap"),
  progressBar: $("#progressBar"),
  progressText: $("#progressText"),
  progressStage: $("#progressStage"),
  progressToggleBtn: $("#progressToggleBtn"),
  progressDetails: $("#progressDetails"),
  progressScanned: $("#progressScanned"),
  progressTarget: $("#progressTarget"),
  progressCandidates: $("#progressCandidates"),
  progressBatch: $("#progressBatch"),
  progressCurrentAccount: $("#progressCurrentAccount"),
  progressEnriched: $("#progressEnriched"),
  progressFailed: $("#progressFailed"),
  progressAvailable: $("#progressAvailable"),
  progressElapsed: $("#progressElapsed"),
  candidateBody: $("#candidateBody"),
  selectAllBtn: $("#selectAllBtn"),
  clearSelectionBtn: $("#clearSelectionBtn"),
  exportBtn: $("#exportBtn"),
  executeBtn: $("#executeBtn"),
  selectionCount: $("#selectionCount"),
  logList: $("#logList"),
  exportLogsBtn: $("#exportLogsBtn"),
  clearLogsBtn: $("#clearLogsBtn"),
  toast: $("#toast")
};

const themeButtons = $$(".theme-option");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampNumber(value, min, max, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
}

function formatNumber(value) {
  return new Intl.NumberFormat("zh-CN").format(Number(value || 0));
}

function formatTime(timestamp = Date.now()) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(new Date(timestamp));
}

function formatDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

let toastTimer = null;
function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.toggle("is-error", isError);
  elements.toast.classList.add("is-visible");
  toastTimer = setTimeout(() => elements.toast.classList.remove("is-visible"), 3500);
}

function setTheme(theme) {
  const value = ["system", "light", "dark"].includes(theme) ? theme : "system";
  const changed = document.documentElement.dataset.theme !== value;
  document.documentElement.dataset.theme = value;
  localStorage.setItem("bili-cleaner-theme", value);
  if (changed) {
    document.body.classList.add("theme-changing");
    setTimeout(() => document.body.classList.remove("theme-changing"), 300);
  }
  themeButtons.forEach((button) => {
    const active = button.dataset.themeValue === value;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function setActivity(mode = null) {
  document.body.classList.toggle("is-busy", Boolean(mode));
  document.body.dataset.activity = mode || "";
}

const panelAnimations = new WeakMap();
function replayPanelAnimation(element) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  panelAnimations.get(element)?.cancel();
  const animation = element.animate(
    [
      { opacity: 0.58, transform: "translate3d(0, 6px, 0)" },
      { opacity: 1, transform: "translate3d(0, 0, 0)" }
    ],
    { duration: 230, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
  );
  panelAnimations.set(element, animation);
  animation.addEventListener("finish", () => panelAnimations.delete(element), { once: true });
  animation.addEventListener("cancel", () => panelAnimations.delete(element), { once: true });
}

async function readStorage(key, fallback) {
  const result = await chrome.storage.local.get(key);
  return result[key] ?? fallback;
}

async function writeStorage(key, value) {
  await chrome.storage.local.set({ [key]: value });
}

async function addLog(type, message, detail = null, level = "info") {
  const entry = { id: crypto.randomUUID(), timestamp: Date.now(), type, message, detail, level };
  state.logs.unshift(entry);
  state.logs = state.logs.slice(0, 1000);
  await writeStorage(STORAGE_KEYS.logs, state.logs);
  if (state.tab === "logs") renderLogs();
}

function readSettingsFromForm() {
  return {
    settingsVersion: 3,
    scanLimit: elements.scanLimitSelect.value,
    customLimit: clampNumber(elements.customLimitInput.value, 1, 50000, 1000),
    skipCount: clampNumber(elements.skipCountInput.value, 0, 50000, 0),
    delay: clampNumber(elements.delayInput.value, 800, 30000, 1600),
    preset: elements.presetSelect.value,
    matchMode: elements.matchModeSelect.value,
    whitelist: elements.whitelistInput.value.trim(),
    unknownPolicy: elements.unknownPolicySelect.value,
    followersRule: elements.followersRuleInput.checked,
    followerMin: clampNumber(elements.followerMinInput.value, 0, 1000000000, 0),
    followerMax: clampNumber(elements.followerMaxInput.value, 0, 1000000000, 1000),
    includeKeywords: elements.includeKeywordsInput.value.trim(),
    excludeKeywords: elements.excludeKeywordsInput.value.trim(),
    officialFilter: elements.officialFilterSelect.value,
    mutualFilter: elements.mutualFilterSelect.value,
    specialFilter: elements.specialFilterSelect.value,
    tagFilter: elements.tagFilterInput.value.trim(),
    riskThreshold: clampNumber(elements.riskThresholdInput.value, 1, 20, 3),
    riskKeywords: elements.riskKeywordsInput.value.trim(),
    riskDefaultAvatar: elements.riskDefaultAvatarInput.checked,
    riskBlankSign: elements.riskBlankSignInput.checked,
    riskContact: elements.riskContactInput.checked,
    riskVerifiedDiscount: elements.riskVerifiedDiscountInput.checked,
    detailLookup: elements.detailLookupInput.checked,
    inactiveDays: clampNumber(elements.inactiveDaysInput.value, 0, 10000, 0),
    neverPosted: elements.neverPostedInput.checked,
    recentWindow: clampNumber(elements.recentWindowInput.value, 1, 3650, 90),
    recentPostMax: clampNumber(elements.recentPostMaxInput.value, -1, 10000, -1),
    ratioMin: Math.max(0, Number.parseFloat(elements.ratioMinInput.value) || 0),
    abnormalOnly: elements.abnormalOnlyInput.checked
  };
}

function writeSettingsToForm(settings) {
  elements.scanLimitSelect.value = ["100", "500", "all", "custom"].includes(String(settings.scanLimit)) ? String(settings.scanLimit) : "500";
  elements.customLimitInput.value = settings.customLimit;
  elements.skipCountInput.value = settings.skipCount;
  elements.customLimitWrap.classList.toggle("is-hidden", elements.scanLimitSelect.value !== "custom");
  elements.delayInput.value = settings.delay;
  elements.presetSelect.value = settings.preset;
  elements.matchModeSelect.value = settings.matchMode;
  elements.whitelistInput.value = settings.whitelist;
  elements.unknownPolicySelect.value = settings.unknownPolicy;
  elements.followersRuleInput.checked = settings.followersRule;
  elements.followerMinInput.value = settings.followerMin;
  elements.followerMaxInput.value = settings.followerMax;
  elements.includeKeywordsInput.value = settings.includeKeywords;
  elements.excludeKeywordsInput.value = settings.excludeKeywords;
  elements.officialFilterSelect.value = settings.officialFilter;
  elements.mutualFilterSelect.value = settings.mutualFilter;
  elements.specialFilterSelect.value = settings.specialFilter;
  elements.tagFilterInput.value = settings.tagFilter;
  elements.riskThresholdInput.value = settings.riskThreshold;
  elements.riskKeywordsInput.value = settings.riskKeywords;
  elements.riskDefaultAvatarInput.checked = settings.riskDefaultAvatar;
  elements.riskBlankSignInput.checked = settings.riskBlankSign;
  elements.riskContactInput.checked = settings.riskContact;
  elements.riskVerifiedDiscountInput.checked = settings.riskVerifiedDiscount;
  elements.detailLookupInput.checked = settings.detailLookup;
  elements.inactiveDaysInput.value = settings.inactiveDays;
  elements.neverPostedInput.checked = settings.neverPosted;
  elements.recentWindowInput.value = settings.recentWindow;
  elements.recentPostMaxInput.value = settings.recentPostMax;
  elements.ratioMinInput.value = settings.ratioMin;
  elements.abnormalOnlyInput.checked = settings.abnormalOnly;
  const hasAdvancedSettings = settings.skipCount > 0
    || settings.delay !== DEFAULT_SETTINGS.delay
    || settings.matchMode !== "all"
    || Boolean(settings.whitelist)
    || settings.unknownPolicy !== "exclude"
    || Boolean(settings.includeKeywords)
    || Boolean(settings.excludeKeywords)
    || settings.officialFilter !== "any"
    || settings.mutualFilter !== "any"
    || settings.specialFilter !== "any"
    || Boolean(settings.tagFilter)
    || settings.detailLookup;
  elements.advancedFilters.open = hasAdvancedSettings;
}

function applyPreset(name) {
  const commonReset = () => {
    elements.matchModeSelect.value = "all";
    elements.followersRuleInput.checked = false;
    elements.includeKeywordsInput.value = "";
    elements.excludeKeywordsInput.value = "";
    elements.officialFilterSelect.value = "any";
    elements.mutualFilterSelect.value = "any";
    elements.specialFilterSelect.value = "any";
    elements.tagFilterInput.value = "";
    elements.detailLookupInput.checked = false;
    elements.inactiveDaysInput.value = 0;
    elements.neverPostedInput.checked = false;
    elements.recentPostMaxInput.value = -1;
    elements.ratioMinInput.value = 0;
    elements.abnormalOnlyInput.checked = false;
  };

  if (name === "custom") return;
  commonReset();
  if (name === "smallCreator") {
    elements.followersRuleInput.checked = true;
    elements.followerMinInput.value = 0;
    elements.followerMaxInput.value = 1000;
  } else if (name === "inactive") {
    elements.detailLookupInput.checked = true;
    elements.inactiveDaysInput.value = 365;
  } else if (name === "neverPosted") {
    elements.detailLookupInput.checked = true;
    elements.neverPostedInput.checked = true;
  } else if (name === "suspicious") {
    elements.riskThresholdInput.value = 3;
    elements.riskDefaultAvatarInput.checked = true;
    elements.riskBlankSignInput.checked = true;
    elements.riskContactInput.checked = true;
    elements.riskVerifiedDiscountInput.checked = true;
  }
  showToast("已应用筛选预设，可继续调整");
}

async function saveSettings() {
  state.settings = readSettingsFromForm();
  await writeStorage(STORAGE_KEYS.settings, state.settings);
}

async function sendToBili(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({
    channel: CHANNEL,
    type,
    ...payload
  });
  if (!response?.ok) {
    const error = new Error(response?.error || "B站页面请求失败");
    error.code = response?.code;
    throw error;
  }
  return response.data;
}

async function ensureBiliPermission(interactive) {
  const request = { origins: BILI_ORIGINS };
  if (await chrome.permissions.contains(request)) return true;
  if (!interactive) return false;
  return chrome.permissions.request(request);
}

function setConnection(status, title, detail) {
  elements.connectionDot.classList.toggle("is-online", status === "online");
  elements.connectionDot.classList.toggle("is-error", status === "error");
  elements.connectionText.textContent = title;
  elements.sessionText.textContent = detail;
  if (status !== "online") {
    elements.sessionAvatar.removeAttribute("src");
    elements.sessionAvatar.classList.add("is-hidden");
  }
  updateControls();
}

async function connectToBili(interactive = false) {
  setConnection("loading", "正在连接 B站…", "检查访问权限和登录状态");
  try {
    const granted = await ensureBiliPermission(interactive);
    if (!granted) {
      state.session = null;
      setConnection("error", "需要授权访问 B站", "点击“重新连接”，然后在 Edge 提示中选择允许");
      return false;
    }
    state.session = await sendToBili("getSession");
    setConnection("online", state.session.name || `UID ${state.session.mid}`, `已连接 · UID ${state.session.mid}`);
    if (state.session.face) {
      elements.sessionAvatar.src = state.session.face;
      elements.sessionAvatar.classList.remove("is-hidden");
    }
    return true;
  } catch (error) {
    state.session = null;
    setConnection("error", "连接失败", error.message);
    await addLog("连接", error.message, { code: error.code }, "error");
    return false;
  }
}

function parseKeywords(raw) {
  return [...new Set(raw.split(/[,，\n]/).map((item) => item.trim().toLowerCase()).filter(Boolean))];
}

function looksLikeDefaultAvatar(face) {
  return !face || /noface|default|member\/noface/i.test(face);
}

function assessFanRisk(item, settings) {
  const reasons = [];
  let score = 0;
  const combined = `${item.name || ""} ${item.sign || ""}`.toLowerCase();
  const matchedKeywords = parseKeywords(settings.riskKeywords).filter((keyword) => combined.includes(keyword));

  if (matchedKeywords.length > 0) {
    score += Math.min(4, matchedKeywords.length * 2);
    reasons.push(`关键词：${matchedKeywords.slice(0, 3).join("、")}`);
  }

  const contactPattern = /(?:微信|vx|wx|qq|企鹅|电报|telegram|tg)[：:\s_-]*[a-z0-9_-]{4,}/i;
  if (settings.riskContact && contactPattern.test(combined)) {
    score += 3;
    reasons.push("疑似联系方式");
  }

  if (settings.riskDefaultAvatar && looksLikeDefaultAvatar(item.face)) {
    score += 1;
    reasons.push("默认头像");
  }

  if (settings.riskBlankSign && !String(item.sign || "").trim()) {
    score += 1;
    reasons.push("无签名");
  }

  if (settings.riskVerifiedDiscount && item.officialType >= 0) {
    score = Math.max(0, score - 2);
    reasons.push("已认证（降低风险）");
  }

  if (settings.detailLookup) {
    if (settings.inactiveDays > 0) {
      if (item.neverPosted === true || (item.lastPostAt && (Date.now() / 1000 - item.lastPostAt) >= settings.inactiveDays * 86400)) {
        score += 2;
        reasons.push(`至少 ${settings.inactiveDays} 天未投稿`);
      } else if (!item.activityKnown && settings.unknownPolicy === "include") {
        reasons.push("投稿时间未知");
      }
    }
    if (settings.neverPosted && item.neverPosted === true) {
      score += 2;
      reasons.push("从未投稿");
    }
    if (settings.recentPostMax >= 0 && item.activityKnown) {
      const recentCount = (item.postTimestamps || []).filter(
        (timestamp) => (Date.now() / 1000 - timestamp) <= settings.recentWindow * 86400
      ).length;
      if (recentCount <= settings.recentPostMax) {
        score += 2;
        reasons.push(`${settings.recentWindow} 天内投稿 ${recentCount} 个`);
      }
    }
    const ratio = item.follower === 0 && item.following > 0
      ? Number.POSITIVE_INFINITY
      : item.follower > 0 && item.following != null
        ? item.following / item.follower
        : null;
    if (settings.ratioMin > 0 && ratio != null && ratio >= settings.ratioMin) {
      score += 2;
      reasons.push(`关注/粉丝比 ${Number.isFinite(ratio) ? ratio.toFixed(1) : "∞"}`);
    }
    if (settings.abnormalOnly && item.isAbnormal === true) {
      score += 4;
      reasons.push("账号状态异常");
    }
  }

  return { score, reasons };
}

function isWhitelisted(item, settings) {
  const entries = new Set(String(settings.whitelist || "")
    .split(/[\n,，]/)
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean));
  return entries.has(String(item.mid).toLowerCase()) || entries.has(String(item.name || "").trim().toLowerCase());
}

function evaluateRules(rules, settings) {
  if (!rules.length) return { candidate: false, reasons: [] };
  const evaluated = rules.map((rule) => {
    if (rule.value !== null) return rule;
    return {
      ...rule,
      value: settings.unknownPolicy === "include",
      reason: `${rule.label}：数据未知`
    };
  });
  const candidate = settings.matchMode === "any"
    ? evaluated.some((rule) => rule.value)
    : evaluated.every((rule) => rule.value);
  return { candidate, reasons: evaluated.filter((rule) => rule.value).map((rule) => rule.reason) };
}

function buildDetailRules(item, settings) {
  if (!settings.detailLookup) return [];
  const rules = [];
  if (settings.inactiveDays > 0) {
    const value = item.neverPosted === true
      ? true
      : !item.activityKnown
        ? null
        : Boolean(item.lastPostAt && (Date.now() / 1000 - item.lastPostAt) >= settings.inactiveDays * 86400);
    rules.push({ label: "最后投稿", value, reason: `至少 ${settings.inactiveDays} 天未投稿` });
  }
  if (settings.neverPosted) {
    rules.push({ label: "从未投稿", value: item.neverPosted, reason: "从未投稿" });
  }
  if (settings.recentPostMax >= 0) {
    const recentCount = item.activityKnown
      ? (item.postTimestamps || []).filter((timestamp) => (Date.now() / 1000 - timestamp) <= settings.recentWindow * 86400).length
      : null;
    rules.push({
      label: "近期投稿",
      value: recentCount == null ? null : recentCount <= settings.recentPostMax,
      reason: `${settings.recentWindow} 天内投稿 ${recentCount == null ? "未知" : recentCount} 个`
    });
  }
  if (settings.ratioMin > 0) {
    const ratio = item.follower === 0 && item.following > 0
      ? Number.POSITIVE_INFINITY
      : item.follower > 0 && item.following != null
        ? item.following / item.follower
        : null;
    rules.push({
      label: "关注/粉丝比",
      value: ratio == null ? null : ratio >= settings.ratioMin,
      reason: `关注/粉丝比 ${ratio == null ? "未知" : Number.isFinite(ratio) ? ratio.toFixed(1) : "∞"}`
    });
  }
  if (settings.abnormalOnly) {
    rules.push({ label: "账号状态", value: item.isAbnormal, reason: "账号状态异常" });
  }
  return rules;
}

function candidateFromFollowing(item, settings) {
  if (isWhitelisted(item, settings)) {
    return { ...item, candidate: false, reasons: ["白名单"], riskScore: null, selected: false, status: "已排除" };
  }

  const combined = `${item.name || ""} ${item.sign || ""}`.toLowerCase();
  const excluded = parseKeywords(settings.excludeKeywords).filter((keyword) => combined.includes(keyword));
  if (excluded.length) {
    return { ...item, candidate: false, reasons: [`排除关键词：${excluded.join("、")}`], riskScore: null, selected: false, status: "已排除" };
  }

  const rules = [];
  if (settings.followersRule) {
    rules.push({
      label: "粉丝数",
      value: item.follower == null ? null : item.follower >= settings.followerMin && item.follower <= settings.followerMax,
      reason: `粉丝数 ${formatNumber(item.follower)}（${formatNumber(settings.followerMin)}–${formatNumber(settings.followerMax)}）`
    });
  }
  const includeKeywords = parseKeywords(settings.includeKeywords);
  if (includeKeywords.length) {
    const matched = includeKeywords.filter((keyword) => combined.includes(keyword));
    rules.push({ label: "包含关键词", value: matched.length > 0, reason: `关键词：${matched.join("、") || "未命中"}` });
  }
  if (settings.officialFilter !== "any") {
    const verified = item.officialType >= 0;
    const expected = settings.officialFilter === "verified";
    rules.push({ label: "认证", value: verified === expected, reason: expected ? "已认证" : "未认证" });
  }
  if (settings.mutualFilter !== "any") {
    const mutual = item.attribute === 6;
    const expected = settings.mutualFilter === "mutual";
    rules.push({ label: "互关", value: mutual === expected, reason: expected ? "互相关注" : "非互关" });
  }
  if (settings.specialFilter !== "any") {
    const special = item.special === 1;
    const expected = settings.specialFilter === "only";
    rules.push({ label: "特别关注", value: special === expected, reason: expected ? "特别关注" : "非特别关注" });
  }
  const tagIds = parseKeywords(settings.tagFilter);
  if (tagIds.length) {
    const ownTags = (item.tag || []).map(String);
    const matched = tagIds.filter((tag) => ownTags.includes(tag));
    rules.push({ label: "分组", value: matched.length > 0, reason: `分组：${matched.join("、") || "未命中"}` });
  }
  rules.push(...buildDetailRules(item, settings));

  const result = evaluateRules(rules, settings);
  return { ...item, candidate: result.candidate, reasons: result.reasons, riskScore: null, selected: false, status: "待复核" };
}

function candidateFromFan(item, settings) {
  if (isWhitelisted(item, settings)) {
    return { ...item, candidate: false, reasons: ["白名单"], riskScore: 0, selected: false, status: "已排除" };
  }
  const risk = assessFanRisk(item, settings);
  return {
    ...item,
    candidate: risk.score >= settings.riskThreshold,
    reasons: risk.reasons,
    riskScore: risk.score,
    selected: false,
    status: "待复核"
  };
}

function renderProgressDetails() {
  const progress = state.progress;
  elements.progressScanned.textContent = formatNumber(state.scannedCount);
  elements.progressTarget.textContent = progress.target == null ? "全部" : formatNumber(progress.target);
  elements.progressCandidates.textContent = formatNumber(state.items.length);
  elements.progressBatch.textContent = progress.batch > 0 ? `第 ${progress.batch} 批` : "—";
  elements.progressCurrentAccount.textContent = progress.currentAccount || "—";
  elements.progressEnriched.textContent = formatNumber(progress.enriched);
  elements.progressFailed.textContent = formatNumber(progress.failed);
  elements.progressAvailable.textContent = state.totalCount > 0 ? formatNumber(state.totalCount) : "读取中";
  elements.progressElapsed.textContent = progress.startedAt ? formatDuration(Date.now() - progress.startedAt) : "0 秒";
  elements.progressStage.textContent = progress.stage;
}

function updateProgress(current, total, text, meta = {}) {
  const percent = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  if (meta.stage) state.progress.stage = meta.stage;
  if (meta.batch != null) state.progress.batch = meta.batch;
  if (meta.currentAccount != null) state.progress.currentAccount = meta.currentAccount;
  if (Number.isFinite(total) && meta.updateTarget !== false) state.progress.target = total;
  elements.progressWrap.classList.remove("is-hidden");
  elements.progressBar.style.width = `${percent}%`;
  elements.progressText.textContent = `${text} · ${percent}%`;
  renderProgressDetails();
}

function hideProgressSoon() {
  renderProgressDetails();
}

async function fillFollowingStats(items, target, batch) {
  const results = [...items];
  const pending = results
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.follower == null || item.follower === 0);
  if (!pending.length) return results;

  let cursor = 0;
  const failures = [];
  const worker = async () => {
    while (!state.stopRequested) {
      const taskIndex = cursor;
      cursor += 1;
      if (taskIndex >= pending.length) return;
      const { item, index } = pending[taskIndex];
      updateProgress(state.scannedCount, target, `正在补全粉丝数：${item.name}`, {
        stage: "自动补全核心数据",
        batch,
        currentAccount: item.name
      });
      try {
        const stat = await sendToBili("getRelationStat", { mid: item.mid });
        results[index] = { ...item, follower: stat.follower, following: stat.following };
        state.progress.enriched += 1;
      } catch (error) {
        failures.push({ mid: item.mid, name: item.name, error: error.message });
        state.progress.failed += 1;
      }
      renderProgressDetails();
      await sleep(80);
    }
  };

  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, () => worker()));
  if (failures.length) {
    await addLog("自动补全", `${failures.length} 个账号的粉丝数读取失败`, { failures }, "error");
  }
  return results;
}

async function scan() {
  if (state.running) return;
  if (!state.session && !(await connectToBili())) return;
  await saveSettings();

  state.running = true;
  setActivity("scan");
  state.stopRequested = false;
  state.items = [];
  state.scannedCount = 0;
  state.totalCount = 0;
  state.progress = {
    startedAt: Date.now(),
    target: null,
    batch: 0,
    enriched: 0,
    failed: 0,
    currentAccount: "",
    stage: "准备扫描"
  };
  clearInterval(state.progressTimer);
  state.progressTimer = setInterval(renderProgressDetails, 1000);
  updateControls();
  renderCandidates();

  const kind = state.tab === "fans" ? "fans" : "following";
  const pageSize = 50;
  const skipCount = state.settings.skipCount;
  const scanLimit = state.settings.scanLimit === "all"
    ? Number.POSITIVE_INFINITY
    : state.settings.scanLimit === "custom"
      ? state.settings.customLimit
      : Number(state.settings.scanLimit);
  const startPage = Math.floor(skipCount / pageSize) + 1;
  const offsetInFirstPage = skipCount % pageSize;
  const unique = new Map();
  let reachedEnd = false;

  await addLog("扫描", `开始扫描${kind === "fans" ? "粉丝" : "关注"}列表`, { settings: state.settings });

  try {
    for (let page = startPage; !state.stopRequested && state.scannedCount < scanLimit; page += 1) {
      const target = Number.isFinite(scanLimit) ? scanLimit : Math.max(state.totalCount - skipCount, 1);
      const batch = page - startPage + 1;
      updateProgress(state.scannedCount, target, `正在读取账号 ${state.scannedCount + 1} 起`, { stage: "读取关系列表", batch });
      const result = await sendToBili("getRelationsPage", {
        kind,
        page,
        pageSize
      });

      state.totalCount = result.total;
      if (!result.list.length) {
        reachedEnd = true;
        break;
      }

      const remaining = Number.isFinite(scanLimit) ? Math.max(0, scanLimit - state.scannedCount) : result.list.length;
      let pageItems = (page === startPage ? result.list.slice(offsetInFirstPage) : result.list).slice(0, remaining);
      if (kind === "following" && !state.settings.detailLookup) {
        pageItems = await fillFollowingStats(pageItems, target, batch);
      }
      for (const rawItem of pageItems) {
        if (state.stopRequested || state.scannedCount >= scanLimit) break;
        let item = rawItem;
        updateProgress(state.scannedCount, target, `正在检查：${item.name}`, {
          stage: "应用筛选规则",
          batch,
          currentAccount: item.name
        });
        await sleep(0);
        if (state.settings.detailLookup) {
          try {
            updateProgress(state.scannedCount, target, `正在补查：${item.name}`, {
              stage: "公开资料补查",
              batch,
              currentAccount: item.name
            });
            const detail = await sendToBili("getAccountDetail", { mid: item.mid });
            item = {
              ...item,
              ...detail,
              follower: detail.follower ?? item.follower,
              following: detail.following ?? item.following
            };
            state.progress.enriched += 1;
            await sleep(300);
          } catch (error) {
            item = {
              ...item,
              activityKnown: false,
              lastPostAt: null,
              neverPosted: null,
              isAbnormal: null,
              detailError: error.message
            };
            state.progress.failed += 1;
            await addLog("补查", `${item.name} 的公开资料读取失败`, { mid: item.mid, error: error.message }, "error");
          }
        }

        const assessed = kind === "fans"
          ? candidateFromFan(item, state.settings)
          : candidateFromFollowing(item, state.settings);
        unique.set(assessed.mid, assessed);
        state.scannedCount += 1;
      }

      state.items = [...unique.values()].filter((item) => item.candidate);
      renderCandidates();
      const effectiveTarget = Number.isFinite(scanLimit) ? Math.min(scanLimit, Math.max(result.total - skipCount, 0)) : Math.max(result.total - skipCount, 1);
      updateProgress(state.scannedCount, effectiveTarget, `已扫描 ${state.scannedCount} 个账号`, { stage: "筛选候选", batch });

      if (page * pageSize >= result.total) {
        reachedEnd = true;
        break;
      }
      await sleep(500);
    }

    const snapshot = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      mode: kind,
      accountMid: state.session.mid,
      scannedCount: state.scannedCount,
      totalCount: state.totalCount,
      reachedEnd,
      settings: state.settings,
      candidates: state.items.map(({ selected, ...item }) => item)
    };
    const snapshots = await readStorage(STORAGE_KEYS.snapshots, []);
    await writeStorage(STORAGE_KEYS.snapshots, [snapshot, ...snapshots].slice(0, 10));
    await addLog("扫描", `扫描完成：${state.scannedCount} 个账号，${state.items.length} 个候选`, {
      mode: kind,
      stopped: state.stopRequested,
      reachedEnd
    });
    const completedTarget = state.stopRequested
      ? (state.progress.target || Math.max(state.scannedCount, 1))
      : Math.max(state.scannedCount, 1);
    updateProgress(state.scannedCount, completedTarget, state.stopRequested ? "扫描已暂停" : "扫描完成", {
      stage: state.stopRequested ? "已暂停，结果已保存" : "扫描与筛选完成"
    });
    showToast(state.stopRequested ? "扫描已暂停，当前结果已保存" : `扫描完成，发现 ${state.items.length} 个候选`);
  } catch (error) {
    state.progress.stage = `扫描失败：${error.message}`;
    await addLog("扫描", error.message, { code: error.code }, "error");
    showToast(error.message, true);
    if (error.code === -101 || /登录/.test(error.message)) await connectToBili();
  } finally {
    state.running = false;
    setActivity();
    clearInterval(state.progressTimer);
    state.progressTimer = null;
    updateControls();
    renderCandidates();
    hideProgressSoon();
  }
}

function createText(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function renderCandidates() {
  elements.candidateBody.replaceChildren();

  if (state.items.length === 0) {
    const row = document.createElement("tr");
    row.className = "empty-row";
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.textContent = state.running ? "正在扫描，请稍候…" : "尚无候选数据";
    row.appendChild(cell);
    elements.candidateBody.appendChild(row);
  } else {
    for (const item of state.items) {
      const row = document.createElement("tr");
      row.dataset.mid = item.mid;
      const checkCell = document.createElement("td");
      checkCell.className = "checkbox-cell";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = Boolean(item.selected);
      checkbox.disabled = state.running || item.status === "已验证生效";
      checkbox.setAttribute("aria-label", `选择 ${item.name}`);
      checkbox.addEventListener("change", () => {
        item.selected = checkbox.checked;
        updateControls();
      });
      checkCell.appendChild(checkbox);

      const userCell = document.createElement("td");
      const userWrap = document.createElement("div");
      userWrap.className = "user-cell";
      const avatar = document.createElement("img");
      avatar.className = "avatar";
      avatar.alt = "";
      avatar.referrerPolicy = "no-referrer";
      avatar.src = item.face || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Crect width='64' height='64' fill='%23eceff2'/%3E%3C/svg%3E";
      const identity = document.createElement("div");
      const link = createText("a", "user-name", item.name);
      link.href = `https://space.bilibili.com/${encodeURIComponent(item.mid)}`;
      link.target = "_blank";
      link.rel = "noreferrer";
      identity.append(link, createText("span", "user-mid", `UID ${item.mid}`));
      userWrap.append(avatar, identity);
      userCell.appendChild(userWrap);

      const metricCell = document.createElement("td");
      metricCell.textContent = state.tab === "fans" ? `${item.riskScore} 分` : formatNumber(item.follower);

      const reasonCell = document.createElement("td");
      const reasons = document.createElement("div");
      reasons.className = "reason-list";
      for (const reason of item.reasons) reasons.appendChild(createText("span", "reason-tag", reason));
      reasonCell.appendChild(reasons);

      const statusCell = document.createElement("td");
      const status = createText("span", "status-text", item.status || "待复核");
      status.title = item.statusDetail || "";
      status.classList.toggle("is-success", item.status === "已验证生效");
      status.classList.toggle("is-error", item.status === "失败" || item.status === "未生效");
      status.classList.toggle("is-running", item.status === "执行中");
      statusCell.appendChild(status);
      if (item.statusDetail) statusCell.appendChild(createText("span", "status-detail", item.statusDetail));

      row.append(checkCell, userCell, metricCell, reasonCell, statusCell);
      elements.candidateBody.appendChild(row);
    }
  }

  const modeName = state.tab === "fans" ? "粉丝风险" : "低粉关注";
  elements.resultTitle.textContent = state.running ? `正在扫描${modeName}` : `${modeName}候选`;
  elements.resultSummary.textContent = `已扫描 ${formatNumber(state.scannedCount)} 个账号，当前候选 ${formatNumber(state.items.length)} 个。`;
  updateControls();
}

function selectedItems() {
  return state.items.filter((item) => item.selected && item.status !== "已验证生效");
}

function updateControls() {
  const connected = Boolean(state.session);
  const count = selectedItems().length;
  const hasItems = state.items.length > 0;
  elements.scanBtn.disabled = state.running || !connected || state.tab === "logs";
  elements.stopBtn.disabled = !state.running;
  elements.selectAllBtn.disabled = state.running || !hasItems;
  elements.clearSelectionBtn.disabled = state.running || count === 0;
  elements.exportBtn.disabled = !hasItems;
  elements.executeBtn.disabled = state.running || count === 0 || count > 50 || !connected;
  elements.selectionCount.textContent = count > 50 ? `已选择 ${count} 项（单批上限 50）` : `已选择 ${count} 项`;
}

function chooseAll(value) {
  for (const item of state.items) {
    if (item.status !== "已验证生效") item.selected = value;
  }
  renderCandidates();
}

async function executeSelected() {
  const items = selectedItems();
  if (!items.length || items.length > 50 || state.running) return;

  const isFans = state.tab === "fans";
  const action = isFans ? elements.fanActionSelect.value : "unfollow";
  const actionLabel = action === "unfollow" ? "取消关注" : action === "block" ? "加入黑名单" : "移除粉丝";
  const confirmPhrase = `确认${actionLabel}${items.length}`;
  const warning = "该操作会立即修改你的 B站关系，并在提交后重新验证状态。";
  const typed = prompt(`${warning}\n\n将对 ${items.length} 个账号执行“${actionLabel}”。\n请输入：${confirmPhrase}`);
  if (typed !== confirmPhrase) {
    showToast("确认短语不匹配，已取消执行", true);
    return;
  }

  await saveSettings();
  const backup = {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    type: "pre-action-backup",
    accountMid: state.session.mid,
    action,
    items: items.map((item) => ({ mid: item.mid, name: item.name, reasons: item.reasons }))
  };
  const snapshots = await readStorage(STORAGE_KEYS.snapshots, []);
  await writeStorage(STORAGE_KEYS.snapshots, [backup, ...snapshots].slice(0, 10));
  await addLog("备份", `已在扩展内保存本次操作前快照（${items.length} 个账号）`, { backupId: backup.id, action });

  state.running = true;
  setActivity("action");
  state.stopRequested = false;
  updateControls();
  await addLog("执行", `开始${actionLabel} ${items.length} 个账号`, { action, count: items.length });

  let success = 0;
  let failed = 0;
  let unverified = 0;
  try {
    for (let index = 0; index < items.length && !state.stopRequested; index += 1) {
      const item = items[index];
      item.status = "执行中";
      renderCandidates();
      updateProgress(index, items.length, `${actionLabel}：${item.name}`, { stage: "执行关系操作", batch: index + 1, updateTarget: false });
      try {
        const result = await sendToBili("modifyRelation", { mid: item.mid, action });
        if (result.ok && result.verified) {
          item.status = "已验证生效";
          item.statusDetail = result.message;
          item.selected = false;
          success += 1;
          await addLog("执行", `${actionLabel}成功并已验证：${item.name}`, { mid: item.mid, action, relation: result.relation });
        } else if (result.apiAccepted && !result.verified) {
          item.status = "待确认";
          item.statusDetail = `${result.message}${result.code != null ? `（错误码 ${result.code}）` : ""}`;
          unverified += 1;
          await addLog("验证", `${item.name}：${result.message}`, { mid: item.mid, action, code: result.code }, "error");
        } else {
          item.status = "未生效";
          item.statusDetail = `${result.message}${result.code != null ? `（错误码 ${result.code}）` : ""}`;
          failed += 1;
          await addLog("验证", `${actionLabel}未生效：${item.name} · ${result.message}`, { mid: item.mid, action, relation: result.relation }, "error");
        }
      } catch (error) {
        item.status = "失败";
        item.statusDetail = `${error.message}${error.code != null ? `（错误码 ${error.code}）` : ""}`;
        failed += 1;
        await addLog("执行", `${actionLabel}失败：${item.name} · ${error.message}`, { mid: item.mid, action, code: error.code }, "error");
        if (error.code === -352 || error.code === -412 || /频繁|风控/.test(error.message)) {
          state.stopRequested = true;
          showToast("检测到频控或风控，任务已自动暂停", true);
        }
      }
      renderCandidates();
      updateProgress(index + 1, items.length, `已生效 ${success} · 未生效 ${failed} · 待确认 ${unverified}`, { stage: "回查关系状态", batch: index + 1, updateTarget: false });
      if (!state.stopRequested && index < items.length - 1) await sleep(state.settings.delay);
    }
  } finally {
    state.running = false;
    setActivity();
    await addLog("执行", `任务结束：已生效 ${success}，未生效 ${failed}，待确认 ${unverified}${state.stopRequested ? "，已暂停" : ""}`, { action });
    renderCandidates();
    updateControls();
    hideProgressSoon();
    showToast(`任务结束：已生效 ${success}，未生效 ${failed}，待确认 ${unverified}`, failed > 0 || unverified > 0);
  }
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportSnapshot() {
  downloadJson(`bili-${state.tab}-snapshot-${Date.now()}.json`, {
    exportedAt: new Date().toISOString(),
    accountMid: state.session?.mid || null,
    mode: state.tab,
    scannedCount: state.scannedCount,
    totalCount: state.totalCount,
    settings: state.settings,
    candidates: state.items
  });
}

function renderLogs() {
  elements.logList.replaceChildren();
  if (!state.logs.length) {
    elements.logList.appendChild(createText("p", "muted", "尚无操作日志。"));
    return;
  }
  for (const entry of state.logs) {
    const row = document.createElement("div");
    row.className = "log-entry";
    row.append(
      createText("span", "log-time", formatTime(entry.timestamp)),
      createText("span", "log-type", entry.type),
      createText("span", `log-message${entry.level === "error" ? " is-error" : ""}`, entry.message)
    );
    elements.logList.appendChild(row);
  }
}

function switchTab(tab) {
  if (state.running) {
    showToast("请先暂停当前任务", true);
    return;
  }
  if (tab === state.tab) return;
  state.tab = tab;
  elements.tabs.forEach((button) => button.classList.toggle("is-active", button.dataset.tab === tab));
  const logs = tab === "logs";
  elements.workspacePanel.classList.toggle("is-hidden", logs);
  elements.logsPanel.classList.toggle("is-hidden", !logs);
  if (logs) {
    renderLogs();
    replayPanelAnimation(elements.logsPanel);
    return;
  }

  const fans = tab === "fans";
  elements.modeTitle.textContent = fans ? "粉丝清理" : "关注清理";
  elements.followingFilters.classList.toggle("is-hidden", fans);
  elements.fanFilters.classList.toggle("is-hidden", !fans);
  elements.followingAdvancedFilters.classList.toggle("is-hidden", fans);
  elements.fanAdvancedFilters.classList.toggle("is-hidden", !fans);
  elements.fanActionWrap.classList.toggle("is-hidden", !fans);
  elements.metricHeader.textContent = fans ? "风险分" : "粉丝数";
  state.items = [];
  state.scannedCount = 0;
  state.totalCount = 0;
  renderCandidates();
  replayPanelAnimation(elements.workspacePanel);
}

function bindEvents() {
  themeButtons.forEach((button) => button.addEventListener("click", () => setTheme(button.dataset.themeValue)));
  elements.sessionAvatar.addEventListener("error", () => elements.sessionAvatar.classList.add("is-hidden"));
  elements.tabs.forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.tab)));
  elements.reconnectBtn.addEventListener("click", () => connectToBili(true));
  elements.scanLimitSelect.addEventListener("change", () => {
    elements.customLimitWrap.classList.toggle("is-hidden", elements.scanLimitSelect.value !== "custom");
  });
  elements.progressToggleBtn.addEventListener("click", () => {
    const hidden = elements.progressDetails.classList.toggle("is-hidden");
    elements.progressToggleBtn.textContent = hidden ? "查看详情" : "收起详情";
    elements.progressToggleBtn.setAttribute("aria-expanded", String(!hidden));
  });
  elements.presetSelect.addEventListener("change", () => applyPreset(elements.presetSelect.value));
  for (const control of document.querySelectorAll(".filter-group input, .filter-group textarea, .filter-group select, .quick-filter input, .quick-filter select")) {
    if (control === elements.presetSelect) continue;
    control.addEventListener("input", () => {
      elements.presetSelect.value = "custom";
    });
  }
  elements.openBiliBtn.addEventListener("click", () => chrome.tabs.create({ url: "https://www.bilibili.com/" }));
  elements.scanBtn.addEventListener("click", scan);
  elements.stopBtn.addEventListener("click", () => {
    state.stopRequested = true;
    elements.stopBtn.disabled = true;
    showToast("正在当前步骤结束后暂停…");
  });
  elements.selectAllBtn.addEventListener("click", () => chooseAll(true));
  elements.clearSelectionBtn.addEventListener("click", () => chooseAll(false));
  elements.executeBtn.addEventListener("click", executeSelected);
  elements.exportBtn.addEventListener("click", exportSnapshot);
  elements.exportLogsBtn.addEventListener("click", () => downloadJson(`bili-operation-logs-${Date.now()}.json`, state.logs));
  elements.clearLogsBtn.addEventListener("click", async () => {
    if (!confirm("确认清空本机保存的全部操作日志？此操作无法恢复。")) return;
    state.logs = [];
    await writeStorage(STORAGE_KEYS.logs, []);
    renderLogs();
  });
}

async function init() {
  const savedSettings = await readStorage(STORAGE_KEYS.settings, {});
  const previousSettingsVersion = Number(savedSettings.settingsVersion || 0);
  state.settings = { ...DEFAULT_SETTINGS, ...savedSettings };
  if (previousSettingsVersion < 2 && !parseKeywords(state.settings.riskKeywords).includes("bili_")) {
    state.settings.riskKeywords = `bili_,${state.settings.riskKeywords}`;
  }
  if (previousSettingsVersion < 3) {
    Object.assign(state.settings, {
      preset: "smallCreator",
      skipCount: 0,
      delay: DEFAULT_SETTINGS.delay,
      matchMode: "all",
      whitelist: "",
      unknownPolicy: "exclude",
      followersRule: true,
      followerMin: 0,
      followerMax: 1000,
      includeKeywords: "",
      excludeKeywords: "",
      officialFilter: "any",
      mutualFilter: "any",
      specialFilter: "any",
      tagFilter: "",
      detailLookup: false,
      inactiveDays: 0,
      neverPosted: false,
      recentWindow: DEFAULT_SETTINGS.recentWindow,
      recentPostMax: -1,
      ratioMin: 0,
      abnormalOnly: false
    });
  }
  state.settings.settingsVersion = 3;
  await writeStorage(STORAGE_KEYS.settings, state.settings);
  state.logs = await readStorage(STORAGE_KEYS.logs, []);
  writeSettingsToForm(state.settings);
  setTheme(document.documentElement.dataset.theme);
  bindEvents();
  renderCandidates();
  await connectToBili();
}

init().catch((error) => showToast(`初始化失败：${error.message}`, true));
