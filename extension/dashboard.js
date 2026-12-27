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
  snapshots: "snapshots.v1",
  scanTask: "scanTask.v1",
  actionTask: "actionTask.v1",
  cooldown: "taskSafety.cooldown.v1",
  followingStatsCache: "followingStats.cache.v1"
};

const FOLLOWING_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
const FOLLOWING_CACHE_LIMIT = 10000;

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
  autoResumeWaiting: false,
  paceOverride: null,
  logs: [],
  settings: { ...DEFAULT_SETTINGS },
  safetySettings: { ...BiliTaskSafety.DEFAULTS },
  cooldown: null,
  scanTask: null,
  actionTask: null,
  followingStatsCache: {},
  progress: {
    startedAt: null,
    target: null,
    batch: 0,
    enriched: 0,
    failed: 0,
    lookupRequests: 0,
    currentAccount: "",
    stage: "等待开始"
  },
  progressTimer: null,
  logPage: 0,
  candidatePage: 0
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
  tabs: $$(".side-nav-item"),
  workspacePanel: $("#workspacePanel"),
  logsPanel: $("#logsPanel"),
  favoritesPanel: $("#favoritesPanel"),
  followingOrganizerPanel: $("#followingOrganizerPanel"),
  settingsPanel: $("#settingsPanel"),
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
  restartScanBtn: $("#restartScanBtn"),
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
  executeSelectAllBtn: $("#executeSelectAllBtn"),
  exportBtn: $("#exportBtn"),
  executeBtn: $("#executeBtn"),
  selectionCount: $("#selectionCount"),
  candidatePrevBtn: $("#candidatePrevBtn"),
  candidateNextBtn: $("#candidateNextBtn"),
  candidatePageText: $("#candidatePageText"),
  logList: $("#logList"),
  exportLogsBtn: $("#exportLogsBtn"),
  exportDiagnosticBtn: $("#exportDiagnosticBtn"),
  clearLogsBtn: $("#clearLogsBtn"),
  safetyIndicator: $("#safetyIndicator"),
  safetyStatusText: $("#safetyStatusText"),
  safetyProfileSelect: $("#safetyProfileSelect"),
  safetyCooldownSelect: $("#safetyCooldownSelect"),
  safetyProfileHint: $("#safetyProfileHint"),
  saveSafetySettingsBtn: $("#saveSafetySettingsBtn"),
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
  const value = ["dark", "matcha", "paper", "ink", "aurora", "porcelain", "amber", "terminal"].includes(theme) ? theme : "dark";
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

function updateSafetyIndicator(label = "") {
  const remaining = BiliTaskSafety.remainingCooldown(state.cooldown);
  const cooling = remaining > 0;
  elements.safetyIndicator.classList.toggle("is-cooling", cooling);
  elements.safetyStatusText.textContent = cooling
    ? `冷却中 · ${BiliTaskSafety.formatDuration(remaining)}`
    : label || `${BiliTaskSafety.PROFILES[state.safetySettings.profile].label}模式 · 就绪`;
}

async function waitForSafePace(completedCount) {
  const pacing = BiliTaskSafety.nextDelay({ ...state.safetySettings, profile: state.paceOverride || state.safetySettings.profile }, completedCount);
  const deadline = Date.now() + pacing.delay;
  while (!state.stopRequested && Date.now() < deadline) {
    const remaining = deadline - Date.now();
    updateSafetyIndicator(pacing.rest ? `主动休息 · ${BiliTaskSafety.formatDuration(remaining)}` : "控制请求节奏");
    await BiliTaskSafety.sleep(Math.min(500, remaining));
  }
  updateSafetyIndicator();
}

async function waitForLookupPace(completedCount, weight = 1) {
  const pacing = BiliTaskSafety.nextLookupDelay(completedCount, Math.random(), weight);
  const deadline = Date.now() + pacing.delay;
  while (!state.stopRequested && Date.now() < deadline) {
    const remaining = deadline - Date.now();
    updateSafetyIndicator(pacing.rest ? `资料补查主动休息 · ${BiliTaskSafety.formatDuration(remaining)}` : "控制资料补查节奏");
    await BiliTaskSafety.sleep(Math.min(500, remaining));
  }
  updateSafetyIndicator();
}

function cachedFollowingStat(mid) {
  const entry = state.followingStatsCache[String(mid)];
  return entry && Date.now() - Number(entry.fetchedAt || 0) <= FOLLOWING_CACHE_TTL ? entry : null;
}

async function persistFollowingStatsCache() {
  state.followingStatsCache = BiliTaskSafety.pruneCache(state.followingStatsCache, FOLLOWING_CACHE_TTL, Date.now(), FOLLOWING_CACHE_LIMIT);
  await writeStorage(STORAGE_KEYS.followingStatsCache, state.followingStatsCache);
}

async function activateCooldown(error) {
  state.cooldown = BiliTaskSafety.createCooldown(state.safetySettings, error?.message);
  await writeStorage(STORAGE_KEYS.cooldown, state.cooldown);
  updateSafetyIndicator();
}

function cooldownBlocked() {
  const remaining = BiliTaskSafety.remainingCooldown(state.cooldown);
  if (!remaining) return false;
  showToast(`B站请求仍在冷却，请等待 ${BiliTaskSafety.formatDuration(remaining)}`, true);
  updateSafetyIndicator();
  return true;
}

async function waitForCooldownEnd() {
  while (!state.stopRequested) {
    const remaining = BiliTaskSafety.remainingCooldown(state.cooldown);
    if (remaining <= 0) return true;
    updateSafetyIndicator(`冷却中 · ${BiliTaskSafety.formatDuration(remaining)} · 结束后自动继续`);
    await BiliTaskSafety.sleep(Math.min(1000, remaining));
  }
  return false;
}

async function autoResumeAfterCooldown(taskId) {
  state.autoResumeWaiting = true;
  updateControls();
  try {
    if (state.actionTask?.id !== taskId) return;
    await executeSelected(true);
  } finally {
    state.autoResumeWaiting = false;
    updateControls();
  }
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

function bindAnimatedDetails(details) {
  const summary = details?.querySelector("summary");
  if (!summary) return;
  let animation = null;
  summary.addEventListener("click", (event) => {
    event.preventDefault();
    animation?.cancel();
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      details.open = !details.open;
      return;
    }
    const opening = !details.open;
    const startHeight = details.offsetHeight;
    if (opening) {
      details.open = true;
    } else {
      details.open = false;
      const closedHeight = details.offsetHeight;
      details.open = true;
      details.dataset.closedHeight = String(closedHeight);
    }
    const endHeight = opening ? details.scrollHeight : Number(details.dataset.closedHeight);
    details.classList.add("is-animating");
    animation = details.animate([
      { height: `${startHeight}px`, opacity: 1 },
      { height: `${endHeight}px`, opacity: opening ? 1 : .86 }
    ], {
      duration: opening ? 420 : 360,
      easing: opening ? "cubic-bezier(0.22, 1, 0.36, 1)" : "cubic-bezier(0.4, 0, 0.2, 1)"
    });
    animation.finished.then(() => {
      if (!opening) details.open = false;
      details.classList.remove("is-animating");
      details.style.height = "";
      animation = null;
    }).catch(() => {});
  });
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
  state.logPage = 0;
  await writeStorage(STORAGE_KEYS.logs, state.logs);
  if (state.tab === "logs") renderLogs();
}

function readSettingsFromForm() {
  return {
    settingsVersion: 3,
    scanLimit: elements.scanLimitSelect.value,
    customLimit: clampNumber(elements.customLimitInput.value, 1, 50000, 1000),
    skipCount: clampNumber(elements.skipCountInput.value, 0, 50000, 0),
    delay: DEFAULT_SETTINGS.delay,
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
    error.operation = response?.operation || type;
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

  const failures = [];
  let dirty = 0;
  for (const { item, index } of pending) {
    if (state.stopRequested) break;
    updateProgress(state.scannedCount, target, `正在补全粉丝数：${item.name}`, {
      stage: "自动补全核心数据",
      batch,
      currentAccount: item.name
    });
    const cached = cachedFollowingStat(item.mid);
    if (cached && Number.isFinite(Number(cached.follower))) {
      results[index] = { ...item, follower: Number(cached.follower), following: Number(cached.following || 0) };
      state.progress.enriched += 1;
      renderProgressDetails();
      continue;
    }
    try {
      const stat = await sendToBili("getRelationStat", { mid: item.mid });
      results[index] = { ...item, follower: stat.follower, following: stat.following };
      state.followingStatsCache[String(item.mid)] = { ...(cached || {}), follower: stat.follower, following: stat.following, fetchedAt: Date.now() };
      state.progress.enriched += 1;
      state.progress.lookupRequests = Number(state.progress.lookupRequests || 0) + 1;
      dirty += 1;
      if (dirty >= 10) {
        await persistFollowingStatsCache();
        dirty = 0;
      }
    } catch (error) {
      if (BiliTaskSafety.isRiskError(error)) {
        state.stopRequested = true;
        await persistFollowingStatsCache();
        await activateCooldown(error);
        throw error;
      }
      state.progress.failed += 1;
      failures.push({ mid: item.mid, name: item.name, error: error.message });
    }
    renderProgressDetails();
    if (!state.stopRequested) await waitForLookupPace(state.progress.lookupRequests, state.progress.lookupRequests > 500 ? 1.5 : 1);
  }
  if (dirty > 0) await persistFollowingStatsCache();
  if (failures.length) {
    await addLog("自动补全", `${failures.length} 个账号的粉丝数读取失败`, { failures }, "error");
  }
  return results;
}

function scanLimitFromSettings(settings) {
  if (settings.scanLimit === "all") return Number.POSITIVE_INFINITY;
  return settings.scanLimit === "custom" ? settings.customLimit : Number(settings.scanLimit);
}

async function persistScanTask() {
  if (!state.scanTask) return;
  state.scanTask.scannedCount = state.scannedCount;
  state.scanTask.totalCount = state.totalCount;
  state.scanTask.candidates = state.items.map((item) => ({ ...item }));
  state.scanTask.progress = { ...state.progress };
  state.scanTask.updatedAt = Date.now();
  await writeStorage(STORAGE_KEYS.scanTask, state.scanTask);
}

function hydrateScanTask(task) {
  state.scanTask = task;
  state.tab = task.mode === "fans" ? "fans" : "following";
  state.settings = { ...DEFAULT_SETTINGS, ...(task.settings || {}) };
  state.items = (task.candidates || []).map((item) => ({ ...item }));
  state.scannedCount = Number(task.scannedCount || 0);
  state.totalCount = Number(task.totalCount || 0);
  state.progress = { ...state.progress, ...(task.progress || {}), stage: "已暂停，可继续扫描" };
  writeSettingsToForm(state.settings);
}

async function scan(forceRestart = false) {
  if (state.running) return;
  if (!state.session && !(await connectToBili())) return;
  if (cooldownBlocked()) return;

  const requestedKind = state.tab === "fans" ? "fans" : "following";
  const resumable = !forceRestart && state.scanTask
    && ["running", "paused"].includes(state.scanTask.status)
    && state.scanTask.mode === requestedKind
    && String(state.scanTask.accountMid) === String(state.session.mid);

  if (forceRestart && state.scanTask?.status === "paused") {
    const scanned = Number(state.scanTask.scannedCount || 0);
    if (!confirm(`重新开始扫描吗？\n\n当前已扫描 ${scanned} 个账号，保存的扫描游标将被清除，并按现在的筛选条件从头扫描。`)) return;
  } else if (!resumable && state.scanTask?.status === "paused") {
    const oldName = state.scanTask.mode === "fans" ? "粉丝" : "关注";
    if (!confirm(`当前还有一个暂停的${oldName}扫描。开始新扫描会结束该任务，是否继续？`)) return;
  }

  if (resumable) {
    hydrateScanTask(state.scanTask);
  } else {
    await saveSettings();
    const pageSize = 50;
    const skipCount = state.settings.skipCount;
    state.items = [];
    state.scannedCount = 0;
    state.totalCount = 0;
    state.progress = {
      startedAt: Date.now(), target: null, batch: 0, enriched: 0, failed: 0, lookupRequests: 0,
      currentAccount: "", stage: "准备扫描"
    };
    state.scanTask = {
      id: `scan-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: Date.now(),
      accountMid: state.session.mid,
      mode: requestedKind,
      status: "running",
      settings: { ...state.settings },
      pageSize,
      nextPage: Math.floor(skipCount / pageSize) + 1,
      nextOffset: skipCount % pageSize,
      processedMids: [],
      candidates: []
    };
  }

  state.running = true;
  setActivity("scan");
  state.stopRequested = false;
  state.scanTask.status = "running";
  clearInterval(state.progressTimer);
  state.progressTimer = setInterval(renderProgressDetails, 1000);
  updateControls();
  renderCandidates();
  await persistScanTask();

  const kind = state.scanTask.mode;
  const pageSize = state.scanTask.pageSize || 50;
  const skipCount = state.settings.skipCount;
  const scanLimit = scanLimitFromSettings(state.settings);
  const firstPage = Math.floor(skipCount / pageSize) + 1;
  const unique = new Map(state.items.map((item) => [String(item.mid), item]));
  const processedMids = new Set((state.scanTask.processedMids || []).map(String));
  let reachedEnd = Boolean(state.scanTask.reachedEnd);
  let failedError = null;

  await addLog("扫描", `${resumable ? "继续" : "开始"}扫描${kind === "fans" ? "粉丝" : "关注"}列表`, {
    taskId: state.scanTask.id,
    scannedCount: state.scannedCount,
    nextPage: state.scanTask.nextPage
  });

  try {
    for (let page = state.scanTask.nextPage; !state.stopRequested && state.scannedCount < scanLimit; page += 1) {
      const target = Number.isFinite(scanLimit) ? scanLimit : Math.max(state.totalCount - skipCount, 1);
      const batch = page - firstPage + 1;
      const resumeOffset = state.scanTask.nextPage === page ? Number(state.scanTask.nextOffset || 0) : 0;
      updateProgress(state.scannedCount, target, `正在读取账号 ${state.scannedCount + 1} 起`, { stage: "读取关系列表", batch });
      const result = await sendToBili("getRelationsPage", { kind, page, pageSize });

      state.totalCount = result.total;
      if (!result.list.length) {
        reachedEnd = true;
        break;
      }

      const remaining = Number.isFinite(scanLimit) ? Math.max(0, scanLimit - state.scannedCount) : result.list.length;
      let pageItems = result.list.slice(resumeOffset).slice(0, remaining);
      if (kind === "following" && !state.settings.detailLookup) {
        pageItems = await fillFollowingStats(pageItems, target, batch);
      }

      for (let itemIndex = 0; itemIndex < pageItems.length; itemIndex += 1) {
        if (state.stopRequested || state.scannedCount >= scanLimit) break;
        let item = pageItems[itemIndex];
        const mid = String(item.mid);
        state.scanTask.nextPage = page;
        state.scanTask.nextOffset = resumeOffset + itemIndex;
        if (processedMids.has(mid)) {
          state.scanTask.nextOffset += 1;
          continue;
        }
        updateProgress(state.scannedCount, target, `正在检查：${item.name}`, {
          stage: "应用筛选规则", batch, currentAccount: item.name
        });
        await sleep(0);
        if (state.settings.detailLookup) {
          try {
            updateProgress(state.scannedCount, target, `正在补查：${item.name}`, {
              stage: "公开资料补查", batch, currentAccount: item.name
            });
            const cached = cachedFollowingStat(item.mid);
            let detail = cached?.detailFetchedAt && Date.now() - Number(cached.detailFetchedAt) <= FOLLOWING_CACHE_TTL ? cached.detail : null;
            if (!detail) {
              detail = await sendToBili("getAccountDetail", { mid: item.mid });
              state.progress.lookupRequests = Number(state.progress.lookupRequests || 0) + 2;
              state.followingStatsCache[String(item.mid)] = { ...(cached || {}), ...detail, detail, fetchedAt: Date.now(), detailFetchedAt: Date.now() };
              await persistFollowingStatsCache();
              await waitForLookupPace(state.progress.lookupRequests, state.progress.lookupRequests > 500 ? 3 : 2);
            }
            item = { ...item, ...detail, follower: detail.follower ?? item.follower, following: detail.following ?? item.following };
            state.progress.enriched += 1;
          } catch (error) {
            item = { ...item, activityKnown: false, lastPostAt: null, neverPosted: null, isAbnormal: null, detailError: error.message };
            if (BiliTaskSafety.isRiskError(error)) {
              state.stopRequested = true;
              await persistFollowingStatsCache();
              await activateCooldown(error);
              throw error;
            }
            state.progress.failed += 1;
            await addLog("补查", `${item.name} 的公开资料读取失败`, { mid: item.mid, error: error.message }, "error");
          }
        }

        const assessed = kind === "fans" ? candidateFromFan(item, state.settings) : candidateFromFollowing(item, state.settings);
        if (assessed.candidate) unique.set(mid, assessed);
        processedMids.add(mid);
        state.scannedCount += 1;
        state.scanTask.nextOffset = resumeOffset + itemIndex + 1;
        state.scanTask.processedMids = [...processedMids];
        state.items = [...unique.values()];
        if (state.scannedCount % 5 === 0) await persistScanTask();
      }

      state.items = [...unique.values()];
      renderCandidates();
      const effectiveTarget = Number.isFinite(scanLimit) ? Math.min(scanLimit, Math.max(result.total - skipCount, 0)) : Math.max(result.total - skipCount, 1);
      updateProgress(state.scannedCount, effectiveTarget, `已扫描 ${state.scannedCount} 个账号`, { stage: "筛选候选", batch });

      if (state.scanTask.nextOffset >= result.list.length) {
        state.scanTask.nextPage = page + 1;
        state.scanTask.nextOffset = 0;
      }
      if (page * pageSize >= result.total) {
        reachedEnd = true;
        break;
      }
      await persistScanTask();
      if (!state.stopRequested) await waitForLookupPace(0);
    }
  } catch (error) {
    failedError = error;
    const riskLimited = BiliTaskSafety.isRiskError(error);
    if (riskLimited && !BiliTaskSafety.remainingCooldown(state.cooldown)) await activateCooldown(error);
    const pauseMessage = riskLimited ? BiliTaskSafety.riskPauseMessage(error) : `扫描暂停：${error.message}`;
    state.progress.stage = pauseMessage;
    await addLog("扫描", pauseMessage, {
      code: error.code,
      requestStage: error.operation || "unknown",
      taskId: state.scanTask.id
    }, riskLimited ? "warning" : "error");
    showToast(pauseMessage, true);
    if (error.code === -101 || /登录/.test(error.message)) await connectToBili();
  } finally {
    const paused = state.stopRequested || Boolean(failedError);
    state.scanTask.status = paused ? "paused" : "completed";
    state.scanTask.reachedEnd = reachedEnd;
    state.scanTask.completedAt = paused ? null : Date.now();
    await persistScanTask();

    const snapshot = {
      id: state.scanTask.id,
      timestamp: state.scanTask.createdAt,
      updatedAt: Date.now(),
      mode: kind,
      accountMid: state.session.mid,
      scannedCount: state.scannedCount,
      totalCount: state.totalCount,
      reachedEnd,
      paused,
      settings: state.settings,
      candidates: state.items.map(({ selected, ...item }) => item)
    };
    const snapshots = await readStorage(STORAGE_KEYS.snapshots, []);
    await writeStorage(STORAGE_KEYS.snapshots, [snapshot, ...snapshots.filter((item) => item.id !== snapshot.id)].slice(0, 10));
    await addLog("扫描", `扫描${paused ? "暂停" : "完成"}：${state.scannedCount} 个账号，${state.items.length} 个候选`, {
      mode: kind, taskId: state.scanTask.id, stopped: paused, reachedEnd
    });
    const completedTarget = paused ? (state.progress.target || Math.max(state.scannedCount, 1)) : Math.max(state.scannedCount, 1);
    updateProgress(state.scannedCount, completedTarget, paused ? "扫描已暂停" : "扫描完成", {
      stage: paused && failedError && BiliTaskSafety.isRiskError(failedError)
        ? `${BiliTaskSafety.riskPauseMessage(failedError)}；已保存进度`
        : paused ? "已保存游标，可继续扫描" : "扫描与筛选完成"
    });
    state.running = false;
    setActivity();
    clearInterval(state.progressTimer);
    state.progressTimer = null;
    updateControls();
    renderCandidates();
    hideProgressSoon();
    if (!failedError) showToast(paused ? "扫描已暂停，可从当前位置继续" : `扫描完成，发现 ${state.items.length} 个候选`);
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
    state.candidatePage = 0;
    elements.candidatePrevBtn.disabled = true;
    elements.candidateNextBtn.disabled = true;
    elements.candidatePageText.textContent = "第 1 / 1 页";
    const row = document.createElement("tr");
    row.className = "empty-row";
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.textContent = state.running ? "正在扫描，请稍候…" : "尚无候选数据";
    row.appendChild(cell);
    elements.candidateBody.appendChild(row);
  } else {
    const pageSize = 100;
    const pageCount = Math.ceil(state.items.length / pageSize);
    state.candidatePage = Math.min(state.candidatePage, pageCount - 1);
    const pageItems = state.items.slice(state.candidatePage * pageSize, (state.candidatePage + 1) * pageSize);
    elements.candidatePrevBtn.disabled = state.running || state.candidatePage === 0;
    elements.candidateNextBtn.disabled = state.running || state.candidatePage >= pageCount - 1;
    elements.candidatePageText.textContent = `第 ${state.candidatePage + 1} / ${pageCount} 页 · 共 ${state.items.length} 项`;
    for (const item of pageItems) {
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

function selectionBelongsToActionTask(task, items = selectedItems()) {
  if (!task || !Array.isArray(task.items) || !items.length) return false;
  const taskMids = new Set(task.items.map((item) => String(item.mid)));
  return items.every((item) => taskMids.has(String(item.mid)));
}

function updateControls() {
  const connected = Boolean(state.session);
  const count = selectedItems().length;
  const hasItems = state.items.length > 0;
  const cleanerMode = state.tab === "fans" ? "fans" : "following";
  const canResumeScan = state.scanTask
    && state.scanTask.status === "paused"
    && state.scanTask.mode === cleanerMode
    && (!state.session?.mid || String(state.scanTask.accountMid) === String(state.session.mid));
  const canResumeAction = state.actionTask
    && state.actionTask.status === "paused"
    && state.actionTask.mode === state.tab
    && selectionBelongsToActionTask(state.actionTask)
    && (!state.session?.mid || String(state.actionTask.accountMid) === String(state.session.mid));
  elements.scanBtn.disabled = state.running || !connected || state.tab === "logs";
  elements.scanBtn.textContent = canResumeScan ? "继续扫描" : state.scannedCount ? "重新扫描" : "开始扫描";
  elements.restartScanBtn.classList.toggle("is-hidden", !canResumeScan);
  elements.restartScanBtn.disabled = state.running || !connected;
  elements.stopBtn.disabled = !(state.running || state.autoResumeWaiting);
  elements.selectAllBtn.disabled = state.running || state.autoResumeWaiting || !hasItems;
  elements.clearSelectionBtn.disabled = state.running || state.autoResumeWaiting || count === 0;
  elements.executeSelectAllBtn.disabled = state.running || state.autoResumeWaiting || !hasItems;
  elements.exportBtn.disabled = !hasItems;
  elements.executeBtn.disabled = state.running || state.autoResumeWaiting || count === 0 || !connected;
  elements.executeBtn.textContent = state.autoResumeWaiting
    ? "冷却后自动继续"
    : canResumeAction
      ? `继续执行（剩余 ${count} 项）`
      : count ? `执行已选操作（${count} 项）` : "执行已选操作";
  elements.selectionCount.textContent = `已选择 ${count} 项`;
}

function chooseAll(value) {
  for (const item of state.items) {
    if (item.status !== "已验证生效") item.selected = value;
  }
  renderCandidates();
}

async function executeSelected(autoResume = false) {
  let items = selectedItems();
  if (!items.length || state.running) return;
  if (autoResume) {
    state.stopRequested = false;
    const resumed = await waitForCooldownEnd();
    if (!resumed) return;
    updateSafetyIndicator();
  } else if (cooldownBlocked()) return;

  const totalSelected = items.length;

  const isFans = state.tab === "fans";
  const action = isFans ? elements.fanActionSelect.value : "unfollow";
  const actionLabel = action === "unfollow" ? "取消关注" : action === "block" ? "加入黑名单" : "移除粉丝";
  const activeTask = state.actionTask
    && ["running", "paused"].includes(state.actionTask.status)
    && state.actionTask.mode === state.tab
    && String(state.actionTask.accountMid) === String(state.session.mid);
  const resumable = activeTask
    && state.actionTask.action === action
    && selectionBelongsToActionTask(state.actionTask, items);

  if (activeTask && !resumable && !autoResume) {
    if (!confirm(`当前还有一个暂停的“${state.actionTask.actionLabel}”任务。开始新的清理任务会结束该任务，是否继续？`)) return;
  }

  if (resumable) {
    if (!autoResume && !confirm(`继续任务 #${state.actionTask.id.slice(0, 8)}？\n\n本次将自动执行剩余 ${items.length} 项；已经验证生效的项目不会重复操作。`)) return;
    const selectedMids = new Set(items.map((item) => String(item.mid)));
    state.actionTask.items.forEach((item) => {
      item.selected = item.status !== "已验证生效" && selectedMids.has(String(item.mid));
      if (item.selected) item.status = "等待执行";
    });
    items = state.items.filter((item) => selectedMids.has(String(item.mid)) && item.status !== "已验证生效");
  } else {
    const profile = BiliTaskSafety.PROFILES[state.safetySettings.profile];
    const warning = `执行前检查\n· B站连接：正常\n· 待处理：${totalSelected} 项（一次自动执行全部）\n· 执行节奏：${profile.label}模式（自动间隔与休息）\n· 恢复保障：逐项保存状态，刷新后可恢复\n\n该操作会立即修改你的 B站关系，并在提交后重新验证状态。`;
    if (!confirm(`${warning}\n\n确认对 ${totalSelected} 个账号执行“${actionLabel}”吗？`)) return;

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

    state.actionTask = {
      id: backup.id,
      createdAt: backup.timestamp,
      accountMid: state.session.mid,
      mode: state.tab,
      action,
      actionLabel,
      status: "running",
      items: items.map((item) => ({ ...item, status: "等待执行", selected: true }))
    };
  }
  state.actionTask.status = "running";
  state.actionTask.updatedAt = Date.now();
  await writeStorage(STORAGE_KEYS.actionTask, state.actionTask);

  state.running = true;
  setActivity("action");
  state.stopRequested = false;
  updateControls();
  await addLog("执行", `${resumable ? "继续" : "开始"}${actionLabel} ${items.length} 个账号`, { action, count: items.length, taskId: state.actionTask.id });

  const counts = () => state.actionTask.items.reduce((result, item) => {
    if (item.status === "已验证生效") result.success += 1;
    else if (item.status === "失败" || item.status === "未生效") result.failed += 1;
    else if (item.status === "待确认") result.unverified += 1;
    return result;
  }, { success: 0, failed: 0, unverified: 0 });
  let pausedByRisk = false;
  try {
    for (let index = 0; index < items.length && !state.stopRequested; index += 1) {
      const item = items[index];
      const taskItem = state.actionTask.items.find((entry) => String(entry.mid) === String(item.mid));
      if (taskItem && taskItem.status === "已验证生效") continue;
      item.status = "执行中";
      renderCandidates();
      updateProgress(index, items.length, `${actionLabel}：${item.name}`, { stage: "执行关系操作", updateTarget: false });
      try {
        const result = await sendToBili("modifyRelation", { mid: item.mid, action });
        if (result.ok && result.verified) {
          item.status = "已验证生效";
          item.statusDetail = result.message;
          item.selected = false;
          if (taskItem) Object.assign(taskItem, { status: item.status, statusDetail: item.statusDetail, selected: false });
          await addLog("执行", `${actionLabel}成功并已验证：${item.name}`, { mid: item.mid, action, relation: result.relation });
        } else if (result.apiAccepted && !result.verified) {
          item.status = "待确认";
          item.statusDetail = result.message;
          if (taskItem) Object.assign(taskItem, { status: item.status, statusDetail: item.statusDetail });
          await addLog("验证", `${item.name}：${result.message}`, { mid: item.mid, action, code: result.code }, "error");
        } else {
          item.status = "未生效";
          item.statusDetail = result.message;
          if (taskItem) Object.assign(taskItem, { status: item.status, statusDetail: item.statusDetail });
          await addLog("验证", `${actionLabel}未生效：${item.name} · ${result.message}`, { mid: item.mid, action, relation: result.relation }, "error");
        }
      } catch (error) {
        item.status = "失败";
        item.statusDetail = error.message;
        if (taskItem) Object.assign(taskItem, { status: item.status, statusDetail: item.statusDetail });
        await addLog("执行", `${actionLabel}失败：${item.name} · ${error.message}`, { mid: item.mid, action, code: error.code }, "error");
        if (BiliTaskSafety.isRiskError(error)) {
          state.stopRequested = true;
          pausedByRisk = true;
          state.paceOverride = "conservative";
          await activateCooldown(error);
          showToast("检测到频控或风控，冷却结束后将自动继续剩余任务", true);
        }
      }
      state.actionTask.status = state.stopRequested ? "paused" : "running";
      state.actionTask.updatedAt = Date.now();
      await writeStorage(STORAGE_KEYS.actionTask, state.actionTask);
      renderCandidates();
      const current = counts();
      updateProgress(index + 1, items.length, `累计生效 ${current.success} · 未生效 ${current.failed} · 待确认 ${current.unverified}`, { stage: "回查关系状态", updateTarget: false });
      if (!state.stopRequested && index < items.length - 1) await waitForSafePace(index + 1);
    }
  } finally {
    state.running = false;
    const finalCounts = counts();
    const hasRemaining = state.actionTask.items.some((item) => item.status !== "已验证生效");
    state.actionTask.status = state.stopRequested || hasRemaining ? "paused" : "completed";
    state.actionTask.completedAt = state.actionTask.status === "completed" ? Date.now() : null;
    state.actionTask.updatedAt = Date.now();
    await writeStorage(STORAGE_KEYS.actionTask, state.actionTask);
    setActivity();
    await addLog("执行", `任务${state.actionTask.status === "paused" ? "暂停" : "完成"}：累计生效 ${finalCounts.success}，未生效 ${finalCounts.failed}，待确认 ${finalCounts.unverified}`, { action, taskId: state.actionTask.id });
    renderCandidates();
    updateControls();
    hideProgressSoon();
    showToast(`任务${state.actionTask.status === "paused" ? "已暂停，可继续" : "已完成"}：累计生效 ${finalCounts.success}，未生效 ${finalCounts.failed}，待确认 ${finalCounts.unverified}`, finalCounts.failed > 0 || finalCounts.unverified > 0);
    if (state.actionTask.status === "completed") {
      state.paceOverride = null;
    } else if (pausedByRisk) {
      void autoResumeAfterCooldown(state.actionTask.id);
    }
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

function diagnosticSettings(settings) {
  const hiddenKeys = new Set(["whitelist", "includeKeywords", "excludeKeywords", "riskKeywords"]);
  return Object.fromEntries(Object.entries(settings || {}).filter(([key]) => !hiddenKeys.has(key)));
}

function diagnosticTaskSummary(task) {
  if (!task || typeof task !== "object") return null;
  const items = Array.isArray(task.items) ? task.items : [];
  return {
    id: String(task.id || "").slice(0, 36),
    mode: task.mode || null,
    action: task.action || null,
    status: task.status || null,
    createdAt: task.createdAt || null,
    updatedAt: task.updatedAt || null,
    completedAt: task.completedAt || null,
    nextPage: Number(task.nextPage || 0) || null,
    nextOffset: Number(task.nextOffset || 0),
    scannedCount: Number(task.scannedCount || 0),
    items: BiliTaskSafety.taskSummary(items)
  };
}

function diagnosticOrganizerSnapshot(snapshot, type) {
  const operations = type === "favorites" ? snapshot?.operations : snapshot?.items;
  const invalidCleanup = Array.isArray(snapshot?.invalidCleanup) ? snapshot.invalidCleanup : [];
  return {
    id: String(snapshot?.id || "").slice(0, 36),
    type,
    status: snapshot?.status || null,
    mode: snapshot?.operationMode || snapshot?.mode || null,
    createdAt: snapshot?.createdAt || null,
    operations: BiliTaskSafety.taskSummary(operations),
    invalidCleanup: invalidCleanup.length ? BiliTaskSafety.taskSummary(invalidCleanup) : null,
    createdTargetCount: Array.isArray(snapshot?.createdFolderIds)
      ? snapshot.createdFolderIds.length
      : Array.isArray(snapshot?.createdGroups) ? snapshot.createdGroups.length : 0
  };
}

async function exportDiagnostic() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.settings,
    STORAGE_KEYS.scanTask,
    STORAGE_KEYS.actionTask,
    STORAGE_KEYS.cooldown,
    "favorites.snapshots.v1",
    "followingOrganizer.snapshots.v1"
  ]);
  const manifest = chrome.runtime.getManifest();
  const cleanerSettings = diagnosticSettings(stored[STORAGE_KEYS.settings] || {});
  const favoriteSnapshots = (stored["favorites.snapshots.v1"] || []).slice(0, 5);
  const followingSnapshots = (stored["followingOrganizer.snapshots.v1"] || []).slice(0, 5);
  downloadJson(`bili-diagnostic-${Date.now()}.json`, {
    exportedAt: new Date().toISOString(),
    extension: { name: manifest.name, version: manifest.version, userAgent: navigator.userAgent },
    connection: { connected: Boolean(state.session), accountMidSuffix: state.session?.mid ? String(state.session.mid).slice(-4) : null },
    safety: { settings: state.safetySettings, cooldown: stored[STORAGE_KEYS.cooldown] || null },
    cleaner: {
      settings: cleanerSettings,
      activeScan: diagnosticTaskSummary(stored[STORAGE_KEYS.scanTask]),
      activeAction: diagnosticTaskSummary(stored[STORAGE_KEYS.actionTask])
    },
    favorites: favoriteSnapshots.map((snapshot) => diagnosticOrganizerSnapshot(snapshot, "favorites")),
    followingOrganizer: followingSnapshots.map((snapshot) => diagnosticOrganizerSnapshot(snapshot, "following")),
    recentLogs: state.logs.slice(0, 200).map((entry) => ({ timestamp: entry.timestamp, type: entry.type, level: entry.level }))
  });
  showToast("脱敏诊断已导出，不包含 API 密钥、完整 UID、昵称或标题");
}

function showCleanerMode(mode) {
  const fans = mode === "fans";
  state.tab = fans ? "fans" : "following";
  elements.tabs.forEach((button) => button.classList.toggle("is-active", button.dataset.tab === state.tab));
  elements.workspacePanel.classList.remove("is-hidden");
  elements.logsPanel.classList.add("is-hidden");
  elements.favoritesPanel.classList.add("is-hidden");
  elements.followingOrganizerPanel.classList.add("is-hidden");
  elements.settingsPanel.classList.add("is-hidden");
  elements.modeTitle.textContent = fans ? "粉丝清理" : "关注清理";
  elements.followingFilters.classList.toggle("is-hidden", fans);
  elements.fanFilters.classList.toggle("is-hidden", !fans);
  elements.followingAdvancedFilters.classList.toggle("is-hidden", fans);
  elements.fanAdvancedFilters.classList.toggle("is-hidden", !fans);
  elements.fanActionWrap.classList.toggle("is-hidden", !fans);
  elements.metricHeader.textContent = fans ? "风险分" : "粉丝数";
}

function hydrateActionTask(task) {
  state.actionTask = task;
  showCleanerMode(task.mode);
  state.items = task.items.map((item) => ({ ...item, selected: item.status !== "已验证生效" }));
  state.scannedCount = state.items.length;
  state.totalCount = state.items.length;
  state.stopRequested = false;
  if (state.tab === "fans" && task.action) elements.fanActionSelect.value = task.action;
  renderCandidates();
}

async function restoreScanTask(savedTask = null) {
  const task = savedTask || await readStorage(STORAGE_KEYS.scanTask, null);
  if (!task || !["running", "paused"].includes(task.status) || !Array.isArray(task.candidates)) return false;
  if (task.accountMid && state.session?.mid && String(task.accountMid) !== String(state.session.mid)) return false;
  if (task.status === "running") {
    task.status = "paused";
    task.updatedAt = Date.now();
    await writeStorage(STORAGE_KEYS.scanTask, task);
  }
  hydrateScanTask(task);
  showCleanerMode(task.mode);
  renderCandidates();
  showToast("已恢复上次暂停的扫描，可从保存的位置继续");
  return true;
}

async function restoreActionTask(savedTask = null) {
  const task = savedTask || await readStorage(STORAGE_KEYS.actionTask, null);
  if (!task || !["running", "paused"].includes(task.status) || !Array.isArray(task.items)) return false;
  if (task.accountMid && state.session?.mid && String(task.accountMid) !== String(state.session.mid)) return false;
  if (task.status === "running") {
    task.status = "paused";
    task.updatedAt = Date.now();
    await writeStorage(STORAGE_KEYS.actionTask, task);
  }
  hydrateActionTask(task);
  showToast("已恢复上次暂停的清理任务，可选择剩余项目继续执行");
  return true;
}

function renderLogs() {
  elements.logList.replaceChildren();
  if (!state.logs.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.append(createText("span", "empty-state-icon", "≡"), createText("strong", "", "还没有操作记录"), createText("p", "muted", "完成扫描或执行任务后，记录会显示在这里。"));
    elements.logList.appendChild(empty);
    return;
  }
  const pageSize = 50;
  const pageCount = Math.ceil(state.logs.length / pageSize);
  state.logPage = Math.min(state.logPage, pageCount - 1);
  const pageLogs = state.logs.slice(state.logPage * pageSize, (state.logPage + 1) * pageSize);
  for (const entry of pageLogs) {
    const row = document.createElement("div");
    row.className = "log-entry";
    row.append(
      createText("span", "log-time", formatTime(entry.timestamp)),
      createText("span", "log-type", entry.type),
      createText("span", `log-message${entry.level === "error" ? " is-error" : ""}`, entry.message)
    );
    elements.logList.appendChild(row);
  }
  const pager = document.createElement("div");
  pager.className = "history-pager log-pager";
  const previous = createText("button", "button button-ghost", "上一页");
  const next = createText("button", "button button-ghost", "下一页");
  previous.disabled = state.logPage === 0;
  next.disabled = state.logPage >= pageCount - 1;
  previous.addEventListener("click", () => { state.logPage -= 1; renderLogs(); });
  next.addEventListener("click", () => { state.logPage += 1; renderLogs(); });
  pager.append(previous, createText("span", "", `第 ${state.logPage + 1} / ${pageCount} 页 · 共 ${state.logs.length} 条`), next);
  elements.logList.appendChild(pager);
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
  const favorites = tab === "favorites";
  const followingOrganizer = tab === "following-organizer";
  const settings = tab === "settings";
  elements.workspacePanel.classList.toggle("is-hidden", logs || favorites || followingOrganizer || settings);
  elements.logsPanel.classList.toggle("is-hidden", !logs);
  elements.favoritesPanel.classList.toggle("is-hidden", !favorites);
  elements.followingOrganizerPanel.classList.toggle("is-hidden", !followingOrganizer);
  elements.settingsPanel.classList.toggle("is-hidden", !settings);
  if (settings) {
    replayPanelAnimation(elements.settingsPanel);
    window.dispatchEvent(new CustomEvent("settings:shown"));
    return;
  }
  if (logs) {
    renderLogs();
    replayPanelAnimation(elements.logsPanel);
    return;
  }
  if (favorites) {
    replayPanelAnimation(elements.favoritesPanel);
    window.dispatchEvent(new CustomEvent("favorites:shown"));
    return;
  }
  if (followingOrganizer) {
    replayPanelAnimation(elements.followingOrganizerPanel);
    window.dispatchEvent(new CustomEvent("following-organizer:shown"));
    return;
  }

  showCleanerMode(tab);
  const resumableAction = state.actionTask
    && state.actionTask.status === "paused"
    && state.actionTask.mode === tab
    && (!state.session?.mid || String(state.actionTask.accountMid) === String(state.session.mid));
  const resumableScan = state.scanTask
    && state.scanTask.status === "paused"
    && state.scanTask.mode === tab
    && (!state.session?.mid || String(state.scanTask.accountMid) === String(state.session.mid));
  if (resumableAction) {
    hydrateActionTask(state.actionTask);
  } else if (resumableScan) {
    hydrateScanTask(state.scanTask);
  } else {
    state.items = [];
    state.scannedCount = 0;
    state.totalCount = 0;
  }
  renderCandidates();
  replayPanelAnimation(elements.workspacePanel);
}

function bindEvents() {
  bindAnimatedDetails(elements.advancedFilters);
  themeButtons.forEach((button) => button.addEventListener("click", () => setTheme(button.dataset.themeValue)));
  window.addEventListener("settings:open", () => switchTab("settings"));
  window.addEventListener("safety:changed", async () => {
    state.safetySettings = BiliTaskSafety.normalizeSettings(await readStorage(BiliTaskSafety.STORAGE_KEY, BiliTaskSafety.DEFAULTS));
    state.cooldown = await readStorage(STORAGE_KEYS.cooldown, null);
    updateSafetyIndicator();
  });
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
  elements.scanBtn.addEventListener("click", () => scan(false));
  elements.restartScanBtn.addEventListener("click", () => scan(true));
  elements.stopBtn.addEventListener("click", () => {
    state.stopRequested = true;
    elements.stopBtn.disabled = true;
    showToast("正在当前步骤结束后暂停…");
  });
  elements.selectAllBtn.addEventListener("click", () => chooseAll(true));
  elements.clearSelectionBtn.addEventListener("click", () => chooseAll(false));
  elements.executeSelectAllBtn.addEventListener("click", () => chooseAll(true));
  elements.candidatePrevBtn.addEventListener("click", () => { state.candidatePage -= 1; renderCandidates(); });
  elements.candidateNextBtn.addEventListener("click", () => { state.candidatePage += 1; renderCandidates(); });
  elements.executeBtn.addEventListener("click", executeSelected);
  elements.exportBtn.addEventListener("click", exportSnapshot);
  elements.exportLogsBtn.addEventListener("click", () => downloadJson(`bili-operation-logs-${Date.now()}.json`, state.logs));
  elements.exportDiagnosticBtn.addEventListener("click", exportDiagnostic);
  elements.safetyProfileSelect.addEventListener("change", () => {
    const profile = BiliTaskSafety.PROFILES[elements.safetyProfileSelect.value];
    elements.safetyProfileHint.textContent = `${profile.label}模式：约 ${profile.baseDelay / 1000} 秒基础间隔，每 ${profile.restEvery} 项主动休息。实际间隔会随机浮动。`;
  });
  elements.saveSafetySettingsBtn.addEventListener("click", async () => {
    state.safetySettings = BiliTaskSafety.normalizeSettings({ profile: elements.safetyProfileSelect.value, cooldownMinutes: Number(elements.safetyCooldownSelect.value) });
    await writeStorage(BiliTaskSafety.STORAGE_KEY, state.safetySettings);
    updateSafetyIndicator();
    showToast("安全设置已保存");
  });
  elements.clearLogsBtn.addEventListener("click", async () => {
    if (!confirm("确认清空本机保存的全部操作日志？此操作无法恢复。")) return;
    state.logs = [];
    await writeStorage(STORAGE_KEYS.logs, []);
    renderLogs();
  });
}

async function init() {
  state.safetySettings = BiliTaskSafety.normalizeSettings(await readStorage(BiliTaskSafety.STORAGE_KEY, BiliTaskSafety.DEFAULTS));
  state.cooldown = await readStorage(STORAGE_KEYS.cooldown, null);
  state.followingStatsCache = BiliTaskSafety.pruneCache(await readStorage(STORAGE_KEYS.followingStatsCache, {}), FOLLOWING_CACHE_TTL, Date.now(), FOLLOWING_CACHE_LIMIT);
  if (!BiliTaskSafety.remainingCooldown(state.cooldown)) state.cooldown = null;
  elements.safetyProfileSelect.value = state.safetySettings.profile;
  elements.safetyCooldownSelect.value = String(state.safetySettings.cooldownMinutes);
  elements.safetyProfileSelect.dispatchEvent(new Event("change"));
  updateSafetyIndicator();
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
  elements.safetyProfileSelect.dispatchEvent(new Event("change"));
  renderCandidates();
  await connectToBili();
  state.scanTask = await readStorage(STORAGE_KEYS.scanTask, null);
  state.actionTask = await readStorage(STORAGE_KEYS.actionTask, null);
  const activeScan = state.scanTask && ["running", "paused"].includes(state.scanTask.status);
  const activeAction = state.actionTask && ["running", "paused"].includes(state.actionTask.status);
  if (activeScan || activeAction) {
    const scanUpdatedAt = Number(state.scanTask?.updatedAt || state.scanTask?.createdAt || 0);
    const actionUpdatedAt = Number(state.actionTask?.updatedAt || state.actionTask?.createdAt || 0);
    if (activeAction && actionUpdatedAt >= scanUpdatedAt) await restoreActionTask(state.actionTask);
    else await restoreScanTask(state.scanTask);
  }
}

init().catch((error) => showToast(`初始化失败：${error.message}`, true));
