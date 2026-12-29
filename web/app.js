(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const MAX_BATCH = 20;
  const CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
  const KEYS = {
    ai: "settings.ai.v1",
    safety: "settings.safety.v1",
    theme: "settings.theme.v1",
    cooldown: "safety.cooldown.v1",
    statsCache: "cache.followingStats.v2",
    logs: "logs.v1",
    rollbacks: "ai.rollbacks.v1",
    baselines: "ai.baselines.v1"
  };
  const DEFAULT_RISK_KW = ["bili_", "加微信", "微信", "wx", "qq", "电报", "telegram", "资源", "福利", "同城", "上门", "广告", "推广", "兼职"];

  const state = {
    tab: "following",
    session: null,
    running: false,
    stopRequested: false,
    candidates: [],
    selected: new Set(),
    cleanupResume: null,
    safety: { ...BiliTaskSafety.DEFAULTS },
    cooldown: null,
    statsCache: {},
    logs: [],
    qrTimer: null,
    qrUrl: "",
    aiMode: "favorites",
    aiSettings: { provider: "deepseek", model: "deepseek-chat", apiKey: "", baseUrl: "" },
    aiFolders: [],
    aiGroups: [],
    aiItems: [],
    aiInvalidItems: [],
    aiSchemes: [],
    aiSchemeIndex: 0,
    aiAssignments: new Map(),
    aiSelected: new Set(),
    rollbacks: []
  };

  function showToast(message, isError = false) {
    const el = $("toast");
    el.textContent = String(message || "");
    el.classList.toggle("is-error", Boolean(isError));
    el.classList.add("is-show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("is-show"), 3200);
  }

  async function addLog(text) {
    const line = `[${new Date().toLocaleTimeString()}] ${text}`;
    state.logs.unshift(line);
    state.logs = state.logs.slice(0, 200);
    $("logsList").textContent = state.logs.join("\n") || "暂无日志";
    await BiliBridge.storageSet(KEYS.logs, state.logs).catch(() => {});
  }

  function normalizeImgUrl(url) {
    const raw = String(url || "").trim();
    if (!raw) return "";
    if (raw.startsWith("//")) return `https:${raw}`;
    return raw.replace(/^http:\/\//i, "https://");
  }

  function escapeHtml(text) {
    return String(text || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function updateCooldownUi() {
    const remain = BiliTaskSafety.remainingCooldown(state.cooldown);
    const badge = $("cooldownBadge");
    if (remain > 0) {
      badge.textContent = `冷却 ${BiliTaskSafety.formatDuration(remain)} · 点此解除`;
      badge.classList.remove("is-hidden");
    } else {
      state.cooldown = null;
      badge.classList.add("is-hidden");
    }
    return remain;
  }

  async function clearCooldown() {
    state.cooldown = null;
    await BiliBridge.storageRemove(KEYS.cooldown).catch(() => {});
    updateCooldownUi();
    showToast("已手动解除风控冷却，可继续从断点扫描或执行");
  }

  async function triggerCooldown(reason) {
    if (Number(state.safety.cooldownMinutes) <= 0) {
      await addLog(`检测到风控（冷却已设为 0 分钟，仅断点暂停）：${reason}`);
      return;
    }
    state.cooldown = BiliTaskSafety.createCooldown(state.safety, reason);
    await BiliBridge.storageSet(KEYS.cooldown, state.cooldown).catch(() => {});
    updateCooldownUi();
    await addLog(`触发风控冷却（${state.safety.cooldownMinutes} 分钟）：${reason}`);
  }

  function updateCleanupResumeUi() {
    const hasResume = Boolean(state.cleanupResume && state.cleanupResume.kind === state.tab);
    $("scanBtn").textContent = hasResume ? `继续扫描（已扫 ${state.cleanupResume.scanned}）` : "开始扫描";
    $("restartScanBtn").classList.toggle("is-hidden", !hasResume || state.running);
  }

  async function callWithRiskBackoff(fn, onRetryNotice) {
    try {
      return await fn();
    } catch (err) {
      if (!BiliTaskSafety.isRiskError(err) || state.stopRequested) throw err;
      if (onRetryNotice) onRetryNotice("遇到 B站短暂限流，自动等待 4 秒后重试（保留已有进度）…");
      if (!(await interruptibleSleep(4000))) {
        const stopErr = new Error("用户已暂停");
        stopErr.userStopped = true;
        throw stopErr;
      }
      return await fn();
    }
  }

  function requireLogin() {
    if (!state.session) {
      openLoginModal();
      showToast("请先登录 B站账号", true);
      return false;
    }
    return true;
  }

  async function interruptibleSleep(ms) {
    const end = Date.now() + Math.max(0, Number(ms) || 0);
    while (Date.now() < end) {
      if (state.stopRequested) return false;
      await BiliTaskSafety.sleep(Math.min(150, end - Date.now()));
    }
    return !state.stopRequested;
  }

  function setAiBusy(busy) {
    state.running = busy;
    $("aiScanBtn").disabled = busy;
    $("aiStopBtn").disabled = !busy;
    $("aiSourceSelect").disabled = busy;
    $("aiExecMode").disabled = busy;
    $("aiCleanInvalidBtn").disabled = busy;
    document.querySelectorAll("[data-ai-mode]").forEach((b) => { b.disabled = busy; });
    if (busy) {
      $("aiPlanBtn").disabled = true;
      $("aiClassifyBtn").disabled = true;
      $("aiExecuteBtn").disabled = true;
    } else {
      $("aiPlanBtn").disabled = state.aiItems.length === 0;
      $("aiClassifyBtn").disabled = state.aiSchemes.length === 0;
      $("aiExecuteBtn").disabled = state.aiSelected.size === 0;
    }
  }

  function setAiProgress(current, total) {
    const wrap = $("aiProgressWrap");
    if (!total || total <= 0) {
      wrap.classList.add("is-hidden");
      return;
    }
    wrap.classList.remove("is-hidden");
    const pct = Math.min(100, Math.max(0, Math.round((current / total) * 100)));
    $("aiProgressBar").style.width = `${pct}%`;
  }

  function switchTab(tab) {
    if (state.running && tab !== state.tab && (tab === "following" || tab === "fans")) {
      showToast("当前有任务正在运行，请先点击“暂停/停止”再切换清理页", true);
      return;
    }
    const prevTab = state.tab;
    state.tab = tab;
    document.querySelectorAll(".nav-item").forEach((btn) => btn.classList.toggle("is-active", btn.dataset.tab === tab));
    $("cleanupView").classList.toggle("is-hidden", tab !== "following" && tab !== "fans");
    $("aiView").classList.toggle("is-hidden", tab !== "ai");
    $("settingsView").classList.toggle("is-hidden", tab !== "settings");

    const titles = {
      following: ["关注清理", "扫描关注列表，按粉丝数/互关/关键词筛选并分批安全取关（每批最多 20）"],
      fans: ["粉丝清理", "自动识别高风险营销号/僵尸粉，支持安全移除粉丝或拉黑"],
      ai: ["AI 整理", "免费无限项数 · AI 自动规划收藏夹或关注分组，人工复核后安全执行并支持回退"],
      settings: ["设置与日志", "配置 AI 服务、风控节奏、主题及查看本地运行日志"]
    };
    $("pageTitle").textContent = titles[tab][0];
    $("pageSubtitle").textContent = titles[tab][1];

    if (tab === "following" || tab === "fans") {
      const isFans = tab === "fans";
      $("followingPresetWrap").classList.toggle("is-hidden", isFans);
      $("followerMinWrap").classList.toggle("is-hidden", isFans);
      $("followerMaxWrap").classList.toggle("is-hidden", isFans);
      $("inactiveDaysWrap").classList.toggle("is-hidden", isFans);
      $("totalPostsMaxWrap").classList.toggle("is-hidden", isFans);
      $("mutualWrap").classList.toggle("is-hidden", isFans);
      $("officialWrap").classList.toggle("is-hidden", isFans);
      $("specialWrap").classList.toggle("is-hidden", isFans);
      $("recentWindowWrap").classList.toggle("is-hidden", isFans);
      $("recentPostMaxWrap").classList.toggle("is-hidden", isFans);
      $("ratioMinWrap").classList.toggle("is-hidden", isFans);
      $("followingChecksWrap").classList.toggle("is-hidden", isFans);
      $("fanActionWrap").classList.toggle("is-hidden", !isFans);
      $("fanThresholdWrap").classList.toggle("is-hidden", !isFans);
      $("fanChecksWrap").classList.toggle("is-hidden", !isFans);
      if (prevTab !== tab && (prevTab === "following" || prevTab === "fans")) {
        state.candidates = [];
        state.selected.clear();
        state.cleanupResume = null;
        renderCandidates();
      }
      updateCleanupResumeUi();
    } else if (tab === "ai") {
      loadAiSources().catch(() => {});
      renderRollbacks();
    }
  }

  // ===== 账号登录（扫码 + Cookie 导入） =====
  async function refreshSession() {
    try {
      const status = await BiliBridge.authStatus();
      if (status?.loggedIn && status.session) {
        state.session = status.session;
        $("accountName").textContent = status.session.name || `UID ${status.session.mid}`;
        $("accountUid").textContent = `UID ${status.session.mid}${status.needsRefresh ? " · 建议重新扫码刷新凭据" : ""}`;
        const faceUrl = normalizeImgUrl(status.session.face);
        if (faceUrl) {
          const img = $("accountAvatar");
          img.referrerPolicy = "no-referrer";
          img.onerror = () => img.classList.add("is-hidden");
          img.src = faceUrl;
          img.classList.remove("is-hidden");
        }
        $("openLoginBtn").textContent = "切换账号";
        $("logoutBtn").classList.remove("is-hidden");
        return true;
      }
    } catch (_err) {}
    state.session = null;
    $("accountName").textContent = "未登录";
    $("accountUid").textContent = "点击右侧登录 B站";
    $("accountAvatar").classList.add("is-hidden");
    $("openLoginBtn").textContent = "扫码登录";
    $("logoutBtn").classList.add("is-hidden");
    return false;
  }

  function stopQrPolling() {
    if (state.qrTimer) {
      clearInterval(state.qrTimer);
      state.qrTimer = null;
    }
  }

  async function loadQrCode() {
    stopQrPolling();
    $("qrBox").textContent = "正在获取二维码…";
    $("qrStatusText").textContent = "正在连接 B站登录服务…";
    try {
      const res = await BiliBridge.qrGenerate();
      state.qrUrl = res.url;
      $("qrBox").innerHTML = res.svg;
      $("qrStatusText").textContent = "请使用手机 B站 App 扫描二维码";
      state.qrTimer = setInterval(async () => {
        try {
          const poll = await BiliBridge.qrPoll(res.qrcodeKey);
          $("qrStatusText").textContent = poll.message;
          if (poll.status === "success") {
            stopQrPolling();
            closeLoginModal();
            await refreshSession();
            showToast("B站账号登录成功");
            await addLog(`扫码登录成功：${state.session?.name || ""} (${state.session?.mid || ""})`);
          } else if (poll.status === "expired") {
            stopQrPolling();
          }
        } catch (err) {
          $("qrStatusText").textContent = err.message || "轮询状态失败";
        }
      }, 2000);
    } catch (err) {
      $("qrBox").textContent = "获取失败";
      $("qrStatusText").textContent = err.message || "无法获取登录二维码";
    }
  }

  function openLoginModal() {
    $("loginModal").classList.remove("is-hidden");
    switchLoginTab("qr");
  }

  function closeLoginModal() {
    stopQrPolling();
    $("loginModal").classList.add("is-hidden");
  }

  function switchLoginTab(tab) {
    document.querySelectorAll("[data-login-tab]").forEach((b) => b.classList.toggle("is-active", b.dataset.loginTab === tab));
    $("loginQrPane").classList.toggle("is-hidden", tab !== "qr");
    $("loginCookiePane").classList.toggle("is-hidden", tab !== "cookie");
    if (tab === "qr") loadQrCode();
    else stopQrPolling();
  }

  // ===== 关注 / 粉丝清理（多模式预设 + 完整筛选引擎） =====
  const FOLLOWING_PRESETS = {
    smallCreator: {
      hint: "按粉丝数区间筛选低粉账号，仅补查粉丝数，速度较快",
      values: { followerMin: "0", followerMax: "1000", inactiveDays: "0", totalPostsMax: "", mutualFilter: "any", neverPosted: false, abnormalOnly: false, recentPostMax: "", ratioMin: "0", specialFilter: "exclude", officialFilter: "any" }
    },
    inactive: {
      hint: "自动补查公开投稿记录，筛选超过 180 天未更新视频的断更账号",
      values: { followerMin: "0", followerMax: "", inactiveDays: "180", totalPostsMax: "", mutualFilter: "any", neverPosted: false, abnormalOnly: false, recentPostMax: "", ratioMin: "0", specialFilter: "exclude", officialFilter: "any" }
    },
    neverPosted: {
      hint: "自动补查公开投稿数，筛选从未投稿（0 视频）的账号（也可改总视频数上限）",
      values: { followerMin: "0", followerMax: "", inactiveDays: "0", totalPostsMax: "0", mutualFilter: "any", neverPosted: true, abnormalOnly: false, recentPostMax: "", ratioMin: "0", specialFilter: "exclude", officialFilter: "any" }
    },
    nonMutual: {
      hint: "仅筛选单向关注（未互关）且非特别关注的账号，无需补查资料，极速扫描",
      values: { followerMin: "0", followerMax: "", inactiveDays: "0", totalPostsMax: "", mutualFilter: "nonMutual", neverPosted: false, abnormalOnly: false, recentPostMax: "", ratioMin: "0", specialFilter: "exclude", officialFilter: "any" }
    },
    abnormal: {
      hint: "自动补查账号公开状态，筛选异常或被封禁的账号",
      values: { followerMin: "0", followerMax: "", inactiveDays: "0", totalPostsMax: "", mutualFilter: "any", neverPosted: false, abnormalOnly: true, recentPostMax: "", ratioMin: "0", specialFilter: "exclude", officialFilter: "any" }
    },
    custom: {
      hint: "自由组合粉丝数、未更新天数、总视频数、关键词与高级条件",
      values: null
    }
  };

  function applyFollowingPreset(presetKey) {
    const def = FOLLOWING_PRESETS[presetKey] || FOLLOWING_PRESETS.custom;
    document.querySelectorAll("#followingPresetBar .preset-chip").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.preset === presetKey);
    });
    $("presetHint").textContent = def.hint;
    if (!def.values) {
      $("advancedFilterDetails").open = true;
      return;
    }
    const v = def.values;
    $("followerMin").value = v.followerMin;
    $("followerMax").value = v.followerMax;
    $("inactiveDays").value = v.inactiveDays;
    $("totalPostsMax").value = v.totalPostsMax;
    $("mutualFilter").value = v.mutualFilter;
    $("neverPostedInput").checked = v.neverPosted;
    $("abnormalOnlyInput").checked = v.abnormalOnly;
    $("recentPostMax").value = v.recentPostMax;
    $("ratioMin").value = v.ratioMin;
    $("specialFilter").value = v.specialFilter;
    $("officialFilter").value = v.officialFilter;
  }

  function readCleanupCriteria() {
    const numOrNull = (id) => {
      const raw = $(id).value.trim();
      if (raw === "") return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const limitVal = $("scanLimit").value;
    const maxScan = limitVal === "all"
      ? Number.POSITIVE_INFINITY
      : limitVal === "custom"
        ? Math.max(1, Number($("customLimit").value) || 1000)
        : Number(limitVal);
    return {
      maxScan,
      skipCount: Math.max(0, Number($("skipCount").value) || 0),
      matchMode: $("matchMode").value,
      unknownPolicy: $("unknownPolicy").value,
      followerMin: numOrNull("followerMin"),
      followerMax: numOrNull("followerMax"),
      inactiveDays: Math.max(0, Number($("inactiveDays").value) || 0),
      totalPostsMax: numOrNull("totalPostsMax"),
      neverPosted: $("neverPostedInput").checked,
      recentWindow: Math.max(1, Number($("recentWindow").value) || 90),
      recentPostMax: numOrNull("recentPostMax"),
      ratioMin: Math.max(0, Number.parseFloat($("ratioMin").value) || 0),
      abnormalOnly: $("abnormalOnlyInput").checked,
      mutualFilter: $("mutualFilter").value,
      officialFilter: $("officialFilter").value,
      specialFilter: $("specialFilter").value,
      includeKeywords: parseCsv($("keywordInput").value),
      excludeKeywords: parseCsv($("excludeKeywordInput").value),
      whitelist: new Set(parseCsv($("whitelistInput").value)),
      riskThreshold: Math.max(1, Number($("riskThreshold").value) || 3),
      riskDefaultAvatar: $("riskDefaultAvatar").checked,
      riskBlankSign: $("riskBlankSign").checked,
      riskContact: $("riskContact").checked,
      riskVerifiedDiscount: $("riskVerifiedDiscount").checked
    };
  }

  function needsActivityLookup(c) {
    return c.inactiveDays > 0 || c.recentPostMax !== null;
  }

  function needsDetailLookup(c) {
    return needsActivityLookup(c) || c.totalPostsMax !== null || c.neverPosted || c.ratioMin > 0 || c.abnormalOnly;
  }

  function needsFollowerLookup(c) {
    return c.followerMax !== null || (c.followerMin !== null && c.followerMin > 0);
  }

  function parseCsv(text) {
    return String(text || "").split(/[,，\n]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  }

  function scoreFanRisk(item, c) {
    const keywords = [...new Set([...DEFAULT_RISK_KW, ...c.includeKeywords])];
    const haystack = `${item.name} ${item.sign}`.toLowerCase();
    if (c.excludeKeywords.some((kw) => haystack.includes(kw))) return { score: 0, reasons: [] };
    const reasons = [];
    let score = 0;
    const hit = keywords.find((kw) => haystack.includes(kw));
    if (hit) { score += 2; reasons.push(`命中“${hit}”`); }
    if (c.riskDefaultAvatar && /noface|default/i.test(item.face || "")) { score += 1; reasons.push("默认头像"); }
    if (c.riskBlankSign && !String(item.sign || "").trim()) { score += 1; reasons.push("空签名"); }
    if (c.riskContact && /(vx|微信|wx|qq|加我|主页|置顶|联系)/i.test(item.sign || "")) { score += 2; reasons.push("疑似引流"); }
    if (c.riskVerifiedDiscount && item.officialType >= 0) { score = Math.max(0, score - 2); }
    return { score, reasons };
  }

  function evaluateFollowing(item, c) {
    const hay = `${item.name} ${item.sign}`.toLowerCase();
    if (c.excludeKeywords.some((kw) => hay.includes(kw))) return null;
    if (c.specialFilter === "exclude" && item.special === 1) return null;
    if (c.specialFilter === "only" && item.special !== 1) return null;

    const rules = [];
    const nowSec = Math.floor(Date.now() / 1000);

    if (c.followerMax !== null || (c.followerMin !== null && c.followerMin > 0)) {
      const min = c.followerMin ?? 0;
      const max = c.followerMax ?? Number.POSITIVE_INFINITY;
      const val = item.follower === null || item.follower === undefined
        ? null
        : item.follower >= min && item.follower <= max;
      rules.push({ val, reason: item.follower == null ? "粉丝未知" : `粉丝 ${item.follower}` });
    }
    if (c.mutualFilter !== "any") {
      const isMutual = item.attribute === 6;
      const ok = c.mutualFilter === "mutual" ? isMutual : !isMutual;
      rules.push({ val: ok, reason: isMutual ? "互关" : "非互关" });
    }
    if (c.officialFilter !== "any") {
      const verified = item.officialType >= 0;
      const ok = c.officialFilter === "verified" ? verified : !verified;
      rules.push({ val: ok, reason: verified ? "已认证" : "未认证" });
    }
    if (c.includeKeywords.length) {
      const hit = c.includeKeywords.find((kw) => hay.includes(kw));
      rules.push({ val: Boolean(hit), reason: hit ? `命中“${hit}”` : "" });
    }
    if (c.inactiveDays > 0) {
      let val = null;
      let reason = "最近投稿未知";
      if (item.lastPostAt) {
        const days = Math.floor((nowSec - item.lastPostAt) / 86400);
        val = days >= c.inactiveDays;
        reason = `${days} 天未更新`;
      } else if (item.neverPosted === true) {
        val = true;
        reason = "从未投稿";
      }
      rules.push({ val, reason });
    }
    if (c.neverPosted) {
      rules.push({ val: item.neverPosted ?? null, reason: item.neverPosted === true ? "从未投稿(0视频)" : "有投稿" });
    }
    if (c.totalPostsMax !== null) {
      const val = item.totalPosts == null ? null : item.totalPosts <= c.totalPostsMax;
      rules.push({ val, reason: item.totalPosts == null ? "视频数未知" : `共 ${item.totalPosts} 视频` });
    }
    if (c.recentPostMax !== null) {
      const cutoff = nowSec - c.recentWindow * 86400;
      const count = item.totalPosts === 0
        ? 0
        : item.activityKnown
          ? (item.postTimestamps || []).filter((ts) => ts >= cutoff).length
          : null;
      const val = count == null ? null : count <= c.recentPostMax;
      rules.push({ val, reason: count == null ? "近期投稿未知" : `近${c.recentWindow}天 ${count} 稿` });
    }
    if (c.ratioMin > 0) {
      const ratio = item.follower === 0 && item.following > 0
        ? Number.POSITIVE_INFINITY
        : item.follower > 0 && item.following != null
          ? item.following / item.follower
          : null;
      const val = ratio == null ? null : ratio >= c.ratioMin;
      rules.push({ val, reason: ratio == null ? "关粉比未知" : `关粉比 ${Number.isFinite(ratio) ? ratio.toFixed(1) : "∞"}` });
    }
    if (c.abnormalOnly) {
      rules.push({ val: item.isAbnormal ?? null, reason: item.isAbnormal ? "账号异常/封禁" : "状态正常" });
    }

    if (!rules.length) {
      return [item.attribute === 6 ? "互相关注" : "单向关注"];
    }

    const resolve = (v) => (v === null ? c.unknownPolicy === "include" : Boolean(v));
    const matched = c.matchMode === "any"
      ? rules.some((r) => resolve(r.val))
      : rules.every((r) => resolve(r.val));
    if (!matched) return null;
    return rules.filter((r) => resolve(r.val) && r.reason).map((r) => r.reason);
  }

  function renderCandidates() {
    const list = $("candidateList");
    $("candidateCount").textContent = `${state.candidates.length} 项`;
    $("selectedCount").textContent = `已选 ${state.selected.size} 项`;
    const execBtn = $("executeCleanupBtn");
    const batchCount = Math.min(MAX_BATCH, state.selected.size);
    execBtn.disabled = state.running || state.selected.size === 0;
    const actionLabel = state.tab === "following" ? "取关" : $("fanAction").value === "block" ? "拉黑" : "移除粉丝";
    execBtn.textContent = state.selected.size > MAX_BATCH
      ? `执行本批 ${batchCount} 项${actionLabel}（共选 ${state.selected.size}）`
      : `执行${actionLabel}（${state.selected.size} 项）`;

    if (!state.candidates.length) {
      list.className = "item-list empty-state";
      list.textContent = "暂无符合条件的候选账号";
      return;
    }
    list.className = "item-list";
    list.innerHTML = state.candidates.slice(0, 200).map((item) => {
      const faceUrl = normalizeImgUrl(item.face);
      const profileUrl = `https://space.bilibili.com/${encodeURIComponent(item.mid)}`;
      return `
      <div class="row-item">
        <input type="checkbox" data-mid="${escapeHtml(item.mid)}" ${state.selected.has(item.mid) ? "checked" : ""}>
        ${faceUrl ? `<img class="avatar" src="${escapeHtml(faceUrl)}" referrerpolicy="no-referrer" loading="lazy" alt="" onerror="this.style.display='none'">` : ""}
        <div class="row-main">
          <div class="row-title">
            <a class="profile-link" href="${escapeHtml(profileUrl)}" data-external="${escapeHtml(profileUrl)}" title="打开 B站个人主页">${escapeHtml(item.name)}</a>
            <span class="muted">UID ${escapeHtml(item.mid)}</span>
          </div>
          <div class="row-sub">${escapeHtml(item.sign || "暂无签名")}</div>
        </div>
        <div class="row-meta"><span class="pill">${escapeHtml(item.reason || "")}</span></div>
      </div>
    `;
    }).join("") + (state.candidates.length > 200 ? `<div class="muted" style="text-align:center;padding:8px;">仅展示前 200 项，共 ${state.candidates.length} 项</div>` : "");
  }

  async function runCleanupScan(restart = false) {
    if (!requireLogin() || state.running) return;
    const remain = updateCooldownUi();
    if (remain > 0) return showToast(`处于风控冷却中（${BiliTaskSafety.formatDuration(remain)}），可点击左下角徽章手动解除`, true);

    const kind = state.tab === "fans" ? "fans" : "following";
    const resuming = !restart && Boolean(state.cleanupResume && state.cleanupResume.kind === kind);
    const c = readCleanupCriteria();
    const needActivity = kind === "following" && needsActivityLookup(c);
    const needDetail = kind === "following" && needsDetailLookup(c);
    const needFollower = kind === "following" && !needDetail && needsFollowerLookup(c);

    state.running = true;
    state.stopRequested = false;
    if (!resuming) {
      state.candidates = [];
      state.selected.clear();
      state.cleanupResume = null;
    }
    $("scanBtn").disabled = true;
    $("restartScanBtn").classList.add("is-hidden");
    $("pauseBtn").disabled = false;
    $("scanProgressWrap").classList.remove("is-hidden");
    renderCandidates();

    const seenMids = new Set(state.candidates.map((x) => x.mid));
    let page = resuming ? state.cleanupResume.page : Math.floor(c.skipCount / 50) + 1;
    let skipInFirstPage = resuming ? state.cleanupResume.itemOffset : c.skipCount % 50;
    let scanned = resuming ? state.cleanupResume.scanned : 0;
    let lookupCount = resuming ? state.cleanupResume.lookupCount : 0;
    let unsavedLookups = 0;
    let finishedAll = false;

    try {
      while (!state.stopRequested && scanned < c.maxScan) {
        $("scanStatusText").textContent = `正在读取第 ${page} 页${needDetail ? "（含投稿资料补查）" : ""}…`;
        const res = await callWithRiskBackoff(
          () => BiliBridge.bili("getRelationsPage", { kind, page, pageSize: 50 }),
          (msg) => { $("scanStatusText").textContent = msg; }
        );
        const rawItems = res.list || [];
        const total = Math.min(Math.max(0, (res.total || rawItems.length) - c.skipCount), c.maxScan);
        if (!rawItems.length) {
          finishedAll = true;
          break;
        }

        const startIdx = skipInFirstPage;
        skipInFirstPage = 0;

        for (let idx = startIdx; idx < rawItems.length; idx += 1) {
          if (state.stopRequested || scanned >= c.maxScan) {
            state.cleanupResume = { kind, page, itemOffset: idx, scanned, lookupCount };
            break;
          }
          let item = rawItems[idx];
          if (c.whitelist.has(item.mid)) {
            scanned += 1;
            continue;
          }

          // 在发起可能触发风控的补查前，先记录精确断点（绝不丢失已有成果）
          state.cleanupResume = { kind, page, itemOffset: idx, scanned, lookupCount };

          if (needDetail) {
            const cached = state.statsCache[item.mid];
            const cacheHit = cached && cached.hasDetail && (!needActivity || cached.hasActivity) && Date.now() - cached.fetchedAt <= CACHE_TTL;
            if (cacheHit) {
              item = { ...item, ...cached };
            } else {
              const weight = lookupCount >= 300 ? 1.5 : 1.1;
              const pace = BiliTaskSafety.nextLookupDelay(lookupCount, Math.random(), weight, state.safety.profile);
              if (!(await interruptibleSleep(pace.delay))) break;
              $("scanStatusText").textContent = `正在补查投稿与资料：${item.name}…`;
              const detail = await callWithRiskBackoff(
                () => BiliBridge.bili("getAccountDetail", { mid: item.mid, needActivity }),
                (msg) => { $("scanStatusText").textContent = msg; }
              );
              item = { ...item, ...detail };
              lookupCount += 1;
              unsavedLookups += 1;
              state.statsCache[item.mid] = { ...(cached || {}), ...detail, hasDetail: true, hasActivity: needActivity || Boolean(cached?.hasActivity), fetchedAt: Date.now() };
            }
          } else if (needFollower && item.follower === null) {
            const cached = state.statsCache[item.mid];
            if (cached && cached.follower != null && Date.now() - cached.fetchedAt <= CACHE_TTL) {
              item.follower = cached.follower;
            } else {
              const weight = lookupCount >= 500 ? 1.4 : 1;
              const pace = BiliTaskSafety.nextLookupDelay(lookupCount, Math.random(), weight, state.safety.profile);
              if (!(await interruptibleSleep(pace.delay))) break;
              const stat = await callWithRiskBackoff(
                () => BiliBridge.bili("getRelationStat", { mid: item.mid }),
                (msg) => { $("scanStatusText").textContent = msg; }
              );
              item.follower = stat.follower;
              lookupCount += 1;
              unsavedLookups += 1;
              state.statsCache[item.mid] = { ...(cached || {}), follower: stat.follower, following: stat.following, fetchedAt: Date.now() };
            }
          }

          scanned += 1;
          state.cleanupResume = { kind, page, itemOffset: idx + 1, scanned, lookupCount };

          if (!seenMids.has(item.mid)) {
            if (kind === "following") {
              const reasons = evaluateFollowing(item, c);
              if (reasons) {
                seenMids.add(item.mid);
                state.candidates.push({ ...item, reason: reasons.join(" · ") });
              }
            } else {
              const { score, reasons } = scoreFanRisk(item, c);
              if (score >= c.riskThreshold) {
                seenMids.add(item.mid);
                state.candidates.push({ ...item, reason: `风险 ${score} · ${reasons.join("、")}` });
              }
            }
          }

          if (unsavedLookups >= 20) {
            unsavedLookups = 0;
            state.statsCache = BiliTaskSafety.pruneCache(state.statsCache, CACHE_TTL);
            BiliBridge.storageSet(KEYS.statsCache, state.statsCache).catch(() => {});
          }

          const pct = total > 0 ? Math.min(100, Math.round((scanned / total) * 100)) : 0;
          $("scanProgressBar").style.width = `${pct}%`;
          $("scanProgressDetail").textContent = `已扫描 ${scanned}/${Number.isFinite(total) ? total : "?"} · 候选 ${state.candidates.length} · 补查 ${lookupCount}`;
        }

        renderCandidates();
        if (state.stopRequested || scanned >= c.maxScan) break;
        if (rawItems.length < 50) {
          finishedAll = true;
          break;
        }
        page += 1;
        state.cleanupResume = { kind, page, itemOffset: 0, scanned, lookupCount };
        if (!(await interruptibleSleep(260))) break;
      }

      if (finishedAll || (!state.stopRequested && scanned >= c.maxScan)) {
        state.cleanupResume = null;
      }
      state.statsCache = BiliTaskSafety.pruneCache(state.statsCache, CACHE_TTL);
      await BiliBridge.storageSet(KEYS.statsCache, state.statsCache).catch(() => {});
      $("scanStatusText").textContent = state.cleanupResume
        ? `已在第 ${scanned} 项暂停，已保留 ${state.candidates.length} 项候选（可点击“继续扫描”续跑或直接清理）`
        : `扫描完成，共筛选出 ${state.candidates.length} 项`;
      await addLog(`${kind === "following" ? "关注" : "粉丝"}扫描${state.cleanupResume ? "暂停保留断点" : "完成"}：扫描 ${scanned}，候选 ${state.candidates.length}`);
    } catch (err) {
      state.statsCache = BiliTaskSafety.pruneCache(state.statsCache, CACHE_TTL);
      await BiliBridge.storageSet(KEYS.statsCache, state.statsCache).catch(() => {});
      if (err?.userStopped) {
        $("scanStatusText").textContent = `已在第 ${scanned} 项暂停，已保留 ${state.candidates.length} 项候选`;
      } else if (BiliTaskSafety.isRiskError(err)) {
        const msg = BiliTaskSafety.riskPauseMessage(err);
        await triggerCooldown(msg);
        $("scanStatusText").textContent = `${msg}（已保留 ${state.candidates.length} 项候选，可续跑或直接清理）`;
        showToast(`${msg}，已保留 ${state.candidates.length} 项成果`, true);
      } else {
        $("scanStatusText").textContent = `${err.message || "扫描失败"}（已保留 ${state.candidates.length} 项候选）`;
        showToast(err.message || "扫描失败", true);
      }
    } finally {
      state.running = false;
      $("scanBtn").disabled = false;
      $("pauseBtn").disabled = true;
      updateCleanupResumeUi();
      renderCandidates();
    }
  }

  async function executeCleanupBatch() {
    if (!requireLogin() || state.running || !state.selected.size) return;
    const remain = updateCooldownUi();
    if (remain > 0) return showToast(`处于风控冷却中，请等待 ${BiliTaskSafety.formatDuration(remain)}`, true);

    const action = state.tab === "following" ? "unfollow" : $("fanAction").value;
    const actionName = action === "unfollow" ? "取消关注" : action === "block" ? "加入黑名单" : "移除粉丝";
    const batch = [...state.selected].slice(0, MAX_BATCH);
    if (!confirm(`确认对本批 ${batch.length} 个账号执行“${actionName}”？\n每次写入后都会自动三次回查确认。`)) return;

    state.running = true;
    state.stopRequested = false;
    $("scanBtn").disabled = true;
    $("pauseBtn").disabled = false;
    $("executeCleanupBtn").disabled = true;
    let okCount = 0;
    let failCount = 0;

    try {
      for (let i = 0; i < batch.length; i += 1) {
        if (state.stopRequested) break;
        const mid = batch[i];
        $("scanStatusText").textContent = `正在${actionName} ${i + 1}/${batch.length} (UID ${mid})…`;
        const res = await BiliBridge.bili("modifyRelation", { mid, action });
        if (res.ok) {
          okCount += 1;
          state.selected.delete(mid);
          state.candidates = state.candidates.filter((c) => c.mid !== mid);
        } else {
          failCount += 1;
          await addLog(`${actionName}未生效 UID ${mid}：${res.message || ""}`);
        }
        renderCandidates();
        if (i + 1 < batch.length && !state.stopRequested) {
          const pace = BiliTaskSafety.nextDelay(state.safety, i + 1);
          await interruptibleSleep(pace.delay);
        }
      }
      const msg = `本批完成：成功 ${okCount}，失败 ${failCount}${state.selected.size ? `，剩余已选 ${state.selected.size}` : ""}`;
      $("scanStatusText").textContent = msg;
      showToast(msg, failCount > 0);
      await addLog(`${actionName}${msg}`);
    } catch (err) {
      if (BiliTaskSafety.isRiskError(err)) {
        await triggerCooldown(err.message);
        showToast("检测到 B站风控信号，已自动暂停并进入冷却", true);
      } else {
        showToast(err.message || "执行失败", true);
      }
    } finally {
      state.running = false;
      $("scanBtn").disabled = false;
      $("pauseBtn").disabled = true;
      renderCandidates();
    }
  }

  // ===== AI 整理（收藏夹 / 关注分组） =====
  async function loadAiSources() {
    if (!state.session) return;
    const select = $("aiSourceSelect");
    const prevValue = select.value || "all";
    if (state.aiMode === "favorites") {
      $("aiSourceLabel").textContent = "来源收藏夹";
      const folders = await BiliBridge.bili("getFavoriteFolders");
      state.aiFolders = folders;
      select.innerHTML = `<option value="all">全部收藏夹</option>` +
        folders.map((f) => `<option value="${f.id}">${escapeHtml(f.title)} (${f.mediaCount})</option>`).join("");
    } else {
      $("aiSourceLabel").textContent = "来源关注分组";
      const groups = await BiliBridge.bili("getFollowTags");
      state.aiGroups = groups;
      select.innerHTML = `<option value="all">全部关注</option>` +
        groups.map((g) => `<option value="${g.id}">${escapeHtml(g.name)} (${g.count})</option>`).join("");
    }
    if ([...select.options].some((opt) => opt.value === prevValue)) {
      select.value = prevValue;
    }
  }

  async function runAiScan() {
    if (!requireLogin() || state.running) return;
    const remain = updateCooldownUi();
    if (remain > 0) return showToast(`处于风控冷却中，请等待 ${BiliTaskSafety.formatDuration(remain)}`, true);

    const scope = String($("aiSourceSelect").value || "all");
    state.stopRequested = false;
    state.aiItems = [];
    state.aiInvalidItems = [];
    state.aiSchemes = [];
    state.aiAssignments.clear();
    state.aiSelected.clear();
    $("aiSchemesCard").classList.add("is-hidden");
    $("aiReviewCard").classList.add("is-hidden");
    $("aiCleanInvalidBtn").classList.add("is-hidden");
    setAiBusy(true);
    setAiProgress(0, 1);
    $("aiStatusText").textContent = "正在准备扫描…";

    try {
      if (state.aiMode === "favorites" && !state.aiFolders.length) await loadAiSources();
      if (state.aiMode === "following" && !state.aiGroups.length) await loadAiSources();
      if ([...$("aiSourceSelect").options].some((o) => o.value === scope)) $("aiSourceSelect").value = scope;

      if (state.aiMode === "favorites") {
        const targets = scope === "all" ? state.aiFolders : state.aiFolders.filter((f) => String(f.id) === scope);
        if (!targets.length) throw new Error("未找到选定的收藏夹，请刷新后重试");
        const totalExpected = targets.reduce((sum, f) => sum + Number(f.mediaCount || 0), 0);
        const byAid = new Map();
        for (const folder of targets) {
          if (state.stopRequested) break;
          let page = 1;
          while (!state.stopRequested) {
            $("aiStatusText").textContent = `正在扫描${scope === "all" ? "" : "选定"}收藏夹「${folder.title}」第 ${page} 页（已扫 ${byAid.size} 项）…`;
            const res = await BiliBridge.bili("getFavoriteResources", { mediaId: folder.id, page, pageSize: 20 });
            for (const v of res.list || []) {
              const existing = byAid.get(v.aid);
              if (existing) {
                if (!existing.originalFolderIds.includes(folder.id)) existing.originalFolderIds.push(folder.id);
              } else {
                byAid.set(v.aid, { ...v, originalFolderIds: [folder.id] });
              }
            }
            setAiProgress(byAid.size, Math.max(totalExpected, byAid.size, 1));
            if (!res.hasMore || !(res.list || []).length) break;
            page += 1;
            if (!(await interruptibleSleep(250))) break;
          }
        }
        const all = [...byAid.values()];
        state.aiInvalidItems = all.filter((v) => v.invalid);
        state.aiItems = all.filter((v) => !v.invalid);
        if (state.aiInvalidItems.length) {
          $("aiCleanInvalidBtn").textContent = `清理失效视频 (${state.aiInvalidItems.length})`;
          $("aiCleanInvalidBtn").classList.remove("is-hidden");
        }
        $("aiStatusText").textContent = state.stopRequested
          ? `已停止扫描：已保留 ${state.aiItems.length} 个有效视频，${state.aiInvalidItems.length} 个已失效（可直接生成方案）`
          : `扫描完成：有效视频 ${state.aiItems.length} 个，已失效 ${state.aiInvalidItems.length} 个`;
      } else {
        const byMid = new Map();
        let page = 1;
        let expectedTotal = 0;
        while (!state.stopRequested) {
          $("aiStatusText").textContent = `扫描关注列表第 ${page} 页（已扫 ${byMid.size} 项）…`;
          const res = scope === "all"
            ? await BiliBridge.bili("getRelationsPage", { kind: "following", page, pageSize: 50 })
            : await BiliBridge.bili("getFollowTagPage", { tagId: Number(scope), page, pageSize: 50 });
          const list = res.list || [];
          if (res.total) expectedTotal = Math.max(expectedTotal, Number(res.total));
          for (const u of list) byMid.set(u.mid, u);
          setAiProgress(byMid.size, Math.max(expectedTotal, byMid.size, 1));
          if (list.length < 50) break;
          page += 1;
          if (!(await interruptibleSleep(300))) break;
        }
        state.aiItems = [...byMid.values()];
        $("aiStatusText").textContent = state.stopRequested
          ? `已停止扫描：已保留 ${state.aiItems.length} 个关注账号（可直接生成方案）`
          : `扫描完成：共 ${state.aiItems.length} 个关注账号`;
      }
      await addLog(`AI 整理扫描${state.stopRequested ? "已停止" : "完成"}（${state.aiMode}）：${state.aiItems.length} 项`);
    } catch (err) {
      if (BiliTaskSafety.isRiskError(err)) {
        const msg = BiliTaskSafety.riskPauseMessage(err);
        await triggerCooldown(msg);
        $("aiStatusText").textContent = msg;
        showToast(msg, true);
      } else {
        $("aiStatusText").textContent = err.message || "扫描失败";
        showToast(err.message || "扫描失败", true);
      }
    } finally {
      setAiBusy(false);
    }
  }

  async function callAi(messages) {
    return BiliBridge.aiRequest({
      provider: state.aiSettings.provider,
      model: state.aiSettings.model,
      apiKey: state.aiSettings.apiKey,
      baseUrl: state.aiSettings.baseUrl,
      messages
    });
  }

  async function runAiPlan() {
    if (!state.aiItems.length || state.running) return;
    state.stopRequested = false;
    setAiBusy(true);
    setAiProgress(0, 0);
    $("aiStatusText").textContent = "AI 正在生成 3 套整理方案…";
    try {
      const instruction = $("aiInstruction").value.trim() || "按主题和使用场景清晰分类，尽量复用已有目录，难以判断的放入待确认。";
      const existing = state.aiMode === "favorites"
        ? state.aiFolders.map((f) => ({ id: f.id, title: f.title, count: f.mediaCount }))
        : state.aiGroups.filter((g) => g.id >= 0).map((g) => ({ id: g.id, name: g.name, count: g.count }));
      const sample = state.aiItems.slice(0, 120).map((x) => state.aiMode === "favorites"
        ? { aid: x.aid, title: x.title, tname: x.tname, up: x.upper?.name || "" }
        : { mid: x.mid, name: x.name, sign: (x.sign || "").slice(0, 80), official: x.officialDesc || "" }
      );
      const res = await callAi([
        { role: "system", content: "你是信息架构助手。只返回严格 JSON：{schemes:[{name,description,categories:[{name,description,existingId}]}]}。给出 3 套不同侧重点的方案，每套必须包含“待确认”。优先复用已有目录并填其 existingId。" },
        { role: "user", content: JSON.stringify({ mode: state.aiMode, instruction, existing, sample }) }
      ]);
      if (state.stopRequested) {
        $("aiStatusText").textContent = "已取消生成方案";
        return;
      }
      const rawSchemes = BiliAiSchema.extractSchemes(res);
      state.aiSchemes = rawSchemes.slice(0, 3).map((s, i) => {
        const norm = BiliAiSchema.normalizeSchemeSource(s, i);
        if (!norm.categories.some((c) => c.name === "待确认")) norm.categories.push({ name: "待确认", description: "人工确认" });
        return norm;
      }).filter((s) => s.categories.length > 0);
      if (!state.aiSchemes.length) throw new Error("AI 未返回有效分类方案");
      state.aiSchemeIndex = 0;
      renderAiSchemes();
      $("aiSchemesCard").classList.remove("is-hidden");
      $("aiStatusText").textContent = `已生成 ${state.aiSchemes.length} 套方案，请选择一套后点击“3. AI 逐项分类”`;
    } catch (err) {
      $("aiStatusText").textContent = err.message || "生成方案失败";
      showToast(err.message || "生成方案失败", true);
    } finally {
      setAiBusy(false);
    }
  }

  function renderAiSchemes() {
    $("aiSchemesList").innerHTML = state.aiSchemes.map((s, idx) => `
      <button class="scheme-card ${idx === state.aiSchemeIndex ? "is-selected" : ""}" data-scheme-idx="${idx}" type="button">
        <strong>${escapeHtml(s.name)}</strong>
        <div class="muted">${escapeHtml(s.description || "")}</div>
        <div class="muted" style="margin-top:6px;">分类：${s.categories.map((c) => escapeHtml(c.name)).join(" / ")}</div>
      </button>
    `).join("");
  }

  async function runAiClassify() {
    const scheme = state.aiSchemes[state.aiSchemeIndex];
    if (!scheme || state.running) return;
    state.stopRequested = false;
    setAiBusy(true);
    setAiProgress(0, state.aiItems.length);
    state.aiAssignments.clear();
    state.aiSelected.clear();

    try {
      const catNames = scheme.categories.map((c) => c.name);
      const batchSize = 35;
      for (let i = 0; i < state.aiItems.length; i += batchSize) {
        if (state.stopRequested) break;
        const slice = state.aiItems.slice(i, i + batchSize);
        const done = Math.min(i + batchSize, state.aiItems.length);
        $("aiStatusText").textContent = `AI 正在分类 ${done}/${state.aiItems.length}…`;
        const compact = slice.map((x) => state.aiMode === "favorites"
          ? { id: String(x.aid), title: x.title, tname: x.tname, up: x.upper?.name || "" }
          : { id: String(x.mid), name: x.name, sign: (x.sign || "").slice(0, 80) }
        );
        const res = await callAi([
          { role: "system", content: "只返回严格 JSON：{items:[{id,category,confidence,reason}]}。category 必须来自给定列表，不确定放“待确认”，reason 不超 24 字。" },
          { role: "user", content: JSON.stringify({ categories: catNames, items: compact }) }
        ]);
        for (const row of res?.items || []) {
          const id = String(row.id ?? row.aid ?? row.mid ?? "");
          if (!id) continue;
          const cat = catNames.includes(row.category) && Number(row.confidence ?? 1) >= 0.65 ? row.category : "待确认";
          state.aiAssignments.set(id, { category: cat, reason: String(row.reason || "") });
          if (cat !== "待确认") state.aiSelected.add(id);
        }
        setAiProgress(done, state.aiItems.length);
      }
      renderAiReview();
      $("aiReviewCard").classList.remove("is-hidden");
      $("aiStatusText").textContent = state.stopRequested
        ? `已停止分类：已保留 ${state.aiSelected.size} 项可执行变更，请复核后执行`
        : `分类完成：已自动勾选 ${state.aiSelected.size} 项可执行变更，请复核后执行`;
    } catch (err) {
      $("aiStatusText").textContent = err.message || "分类失败";
      showToast(err.message || "分类失败", true);
    } finally {
      setAiBusy(false);
    }
  }

  function renderAiReview() {
    $("aiReviewSummary").textContent = `共 ${state.aiItems.length} 项 · 已选 ${state.aiSelected.size} 项`;
    $("aiExecuteBtn").disabled = state.running || state.aiSelected.size === 0;
    const scheme = state.aiSchemes[state.aiSchemeIndex];
    const catNames = scheme ? scheme.categories.map((c) => c.name) : ["待确认"];
    $("aiReviewList").innerHTML = state.aiItems.slice(0, 200).map((item) => {
      const isFav = state.aiMode === "favorites";
      const id = String(isFav ? item.aid : item.mid);
      const title = isFav ? item.title : item.name;
      const href = isFav
        ? (item.bvid ? `https://www.bilibili.com/video/${encodeURIComponent(item.bvid)}` : `https://www.bilibili.com/video/av${encodeURIComponent(item.aid)}`)
        : `https://space.bilibili.com/${encodeURIComponent(item.mid)}`;
      const assign = state.aiAssignments.get(id) || { category: "待确认", reason: "" };
      const optionsHtml = catNames.map((c) => `<option value="${escapeHtml(c)}" ${c === assign.category ? "selected" : ""}>${escapeHtml(c)}</option>`).join("");
      return `
        <div class="row-item">
          <input type="checkbox" data-ai-id="${escapeHtml(id)}" ${state.aiSelected.has(id) ? "checked" : ""}>
          <div class="row-main">
            <div class="row-title"><a class="profile-link" href="${escapeHtml(href)}" data-external="${escapeHtml(href)}" title="${isFav ? "打开视频页面" : "打开 B站个人主页"}">${escapeHtml(title)}</a></div>
            <div class="row-sub">${escapeHtml(assign.reason || "")}</div>
          </div>
          <div class="row-meta"><select class="row-cat-select" data-ai-cat="${escapeHtml(id)}">${optionsHtml}</select></div>
        </div>
      `;
    }).join("");
  }

  async function runAiExecute() {
    if (!requireLogin() || state.running || !state.aiSelected.size) return;
    const remain = updateCooldownUi();
    if (remain > 0) return showToast(`处于风控冷却中，请等待 ${BiliTaskSafety.formatDuration(remain)}`, true);
    const mode = $("aiExecMode").value;
    if (!confirm(`确认执行 ${state.aiSelected.size} 项 ${state.aiMode === "favorites" ? "收藏夹" : "关注分组"} 整理？\n执行前会自动记录回退快照。`)) return;

    state.stopRequested = false;
    setAiBusy(true);
    const scheme = state.aiSchemes[state.aiSchemeIndex];
    const targetCache = new Map();
    const verifiedOps = [];
    let okCount = 0;
    let failCount = 0;

    try {
      const ids = [...state.aiSelected];
      setAiProgress(0, ids.length);
      for (let i = 0; i < ids.length; i += 1) {
        if (state.stopRequested) break;
        const id = ids[i];
        const assign = state.aiAssignments.get(id);
        if (!assign || assign.category === "待确认") continue;
        $("aiStatusText").textContent = `正在写入 ${i + 1}/${ids.length} → ${assign.category}…`;

        if (state.aiMode === "favorites") {
          const video = state.aiItems.find((v) => String(v.aid) === id);
          if (!video) continue;
          let targetId = targetCache.get(assign.category);
          if (!targetId) {
            const catDef = scheme.categories.find((c) => c.name === assign.category);
            const existing = state.aiFolders.find((f) => f.id === Number(catDef?.existingId) || f.title === assign.category);
            if (existing) targetId = existing.id;
            else {
              const created = await BiliBridge.bili("createFavoriteFolder", { title: assign.category, intro: catDef?.description || "" });
              targetId = created.id;
              state.aiFolders.push(created);
            }
            targetCache.set(assign.category, targetId);
          }
          const addRes = await BiliBridge.bili("modifyFavoriteResource", { aid: video.aid, addMediaIds: [targetId], delMediaIds: [] });
          if (addRes.ok) {
            const delIds = mode === "move" ? video.originalFolderIds.filter((fid) => fid !== targetId) : [];
            if (delIds.length) {
              await BiliBridge.bili("modifyFavoriteResource", { aid: video.aid, addMediaIds: [], delMediaIds: delIds });
            }
            okCount += 1;
            verifiedOps.push({ aid: video.aid, added: [targetId], removed: delIds });
            state.aiSelected.delete(id);
          } else {
            failCount += 1;
          }
        } else {
          const user = state.aiItems.find((u) => String(u.mid) === id);
          if (!user) continue;
          let targetId = targetCache.get(assign.category);
          if (targetId === undefined) {
            const catDef = scheme.categories.find((c) => c.name === assign.category);
            const existing = state.aiGroups.find((g) => g.id === Number(catDef?.existingId) || g.name === assign.category);
            if (existing) targetId = existing.id;
            else {
              const created = await BiliBridge.bili("createFollowTag", { name: assign.category });
              targetId = created.id;
              state.aiGroups.push(created);
            }
            targetCache.set(assign.category, targetId);
          }
          const beforeTags = await BiliBridge.bili("getFollowTagMembership", { mid: user.mid });
          const nextTags = mode === "move"
            ? [...new Set([...beforeTags.filter((t) => t === -10), targetId])]
            : [...new Set([...beforeTags.filter((t) => t !== 0), targetId])];
          const res = await BiliBridge.bili("setFollowTags", { mid: user.mid, tagIds: nextTags });
          if (res.ok) {
            okCount += 1;
            verifiedOps.push({ mid: user.mid, beforeTags });
            state.aiSelected.delete(id);
          } else {
            failCount += 1;
          }
        }

        setAiProgress(i + 1, ids.length);
        renderAiReview();
        if (i + 1 < ids.length && !state.stopRequested) {
          const pace = BiliTaskSafety.nextDelay(state.safety, i + 1);
          if (!(await interruptibleSleep(pace.delay))) break;
        }
      }

      if (verifiedOps.length) {
        state.rollbacks.unshift({
          id: `rb_${Date.now()}`,
          mode: state.aiMode,
          createdAt: new Date().toLocaleString(),
          ops: verifiedOps
        });
        state.rollbacks = state.rollbacks.slice(0, 20);
        await BiliBridge.storageSet(KEYS.rollbacks, state.rollbacks);
        renderRollbacks();
      }
      const msg = `${state.stopRequested ? "已停止执行" : "AI 整理执行完成"}：成功 ${okCount}，失败 ${failCount}`;
      $("aiStatusText").textContent = msg;
      showToast(msg, failCount > 0);
      await addLog(msg);
    } catch (err) {
      if (BiliTaskSafety.isRiskError(err)) await triggerCooldown(err.message);
      showToast(err.message || "执行失败", true);
    } finally {
      setAiBusy(false);
    }
  }

  async function cleanInvalidVideos() {
    if (!state.aiInvalidItems.length || state.running) return;
    if (!confirm(`确认从收藏夹中删除 ${state.aiInvalidItems.length} 个已失效视频？`)) return;
    state.stopRequested = false;
    setAiBusy(true);
    const total = state.aiInvalidItems.length;
    setAiProgress(0, total);
    let ok = 0;
    const remaining = [];
    try {
      for (let i = 0; i < state.aiInvalidItems.length; i += 1) {
        if (state.stopRequested) {
          remaining.push(...state.aiInvalidItems.slice(i));
          break;
        }
        const v = state.aiInvalidItems[i];
        $("aiStatusText").textContent = `正在清理失效视频 ${i + 1}/${total}…`;
        const res = await BiliBridge.bili("modifyFavoriteResource", { aid: v.aid, addMediaIds: [], delMediaIds: v.originalFolderIds });
        if (res.ok) ok += 1;
        else remaining.push(v);
        setAiProgress(i + 1, total);
        if (i + 1 < state.aiInvalidItems.length && !state.stopRequested) {
          if (!(await interruptibleSleep(BiliTaskSafety.nextDelay(state.safety, i + 1).delay))) {
            remaining.push(...state.aiInvalidItems.slice(i + 1));
            break;
          }
        }
      }
      state.aiInvalidItems = remaining;
      if (remaining.length) {
        $("aiCleanInvalidBtn").textContent = `清理失效视频 (${remaining.length})`;
      } else {
        $("aiCleanInvalidBtn").classList.add("is-hidden");
      }
      const msg = `${state.stopRequested ? "已停止清理" : "清理完成"}：已删除 ${ok} 个失效视频${remaining.length ? `，剩余 ${remaining.length} 个` : ""}`;
      $("aiStatusText").textContent = msg;
      showToast(msg);
      await addLog(msg);
    } catch (err) {
      if (BiliTaskSafety.isRiskError(err)) await triggerCooldown(err.message);
      showToast(err.message || "清理失败", true);
    } finally {
      setAiBusy(false);
    }
  }

  function renderRollbacks() {
    const card = $("aiRollbackCard");
    if (!state.rollbacks.length) {
      card.classList.add("is-hidden");
      return;
    }
    card.classList.remove("is-hidden");
    $("aiRollbackList").innerHTML = state.rollbacks.map((rb) => `
      <div class="row-item">
        <div class="row-main">
          <div class="row-title">${rb.mode === "favorites" ? "收藏夹整理" : "关注分组整理"} · ${rb.ops.length} 项变更</div>
          <div class="row-sub">${escapeHtml(rb.createdAt)}</div>
        </div>
        <div class="row-meta">
          <button class="btn btn-secondary" data-rb-run="${rb.id}" type="button">回退</button>
          <button class="btn btn-ghost" data-rb-del="${rb.id}" type="button">删除</button>
        </div>
      </div>
    `).join("");
  }

  async function executeRollback(id) {
    const rb = state.rollbacks.find((r) => r.id === id);
    if (!rb || state.running) return;
    if (!confirm(`确认回退这批 ${rb.ops.length} 项变更？`)) return;
    state.stopRequested = false;
    setAiBusy(true);
    setAiProgress(0, rb.ops.length);
    let ok = 0;
    try {
      for (let i = 0; i < rb.ops.length; i += 1) {
        if (state.stopRequested) break;
        const op = rb.ops[i];
        $("aiStatusText").textContent = `正在回退 ${i + 1}/${rb.ops.length}…`;
        if (rb.mode === "favorites") {
          const res = await BiliBridge.bili("modifyFavoriteResource", { aid: op.aid, addMediaIds: op.removed || [], delMediaIds: op.added || [] });
          if (res.ok) ok += 1;
        } else {
          const res = await BiliBridge.bili("setFollowTags", { mid: op.mid, tagIds: op.beforeTags || [0] });
          if (res.ok) ok += 1;
        }
        setAiProgress(i + 1, rb.ops.length);
        if (i + 1 < rb.ops.length && !state.stopRequested) {
          if (!(await interruptibleSleep(BiliTaskSafety.nextDelay(state.safety, i + 1).delay))) break;
        }
      }
      const msg = `${state.stopRequested ? "已停止回退" : "回退完成"}：成功 ${ok}/${rb.ops.length}`;
      $("aiStatusText").textContent = msg;
      showToast(msg);
      await addLog(`回退（${rb.id}）：${ok}/${rb.ops.length}`);
    } catch (err) {
      if (BiliTaskSafety.isRiskError(err)) await triggerCooldown(err.message);
      showToast(err.message || "回退失败", true);
    } finally {
      setAiBusy(false);
    }
  }

  // ===== 初始化与事件绑定 =====
  async function init() {
    try {
      const info = await BiliBridge.appInfo();
      $("portableBadge").textContent = info.portable ? `便携模式 v${info.version}` : `${info.platform} v${info.version}`;
      $("dataDirText").textContent = `数据目录：${info.dataDir}`;
    } catch (_err) {}

    const VALID_THEMES = new Set(["dark", "matcha", "paper", "ink", "aurora", "porcelain", "amber", "terminal"]);
    function applyTheme(theme) {
      const safe = VALID_THEMES.has(theme) ? theme : "dark";
      document.documentElement.dataset.theme = safe;
      document.querySelectorAll("#themeGallery .theme-option").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.themeValue === safe);
      });
      return safe;
    }

    const savedTheme = await BiliBridge.storageGet(KEYS.theme, "dark");
    applyTheme(savedTheme);

    state.safety = BiliTaskSafety.normalizeSettings(await BiliBridge.storageGet(KEYS.safety, BiliTaskSafety.DEFAULTS));
    $("safetyProfile").value = state.safety.profile;
    $("safetyCooldown").value = String(state.safety.cooldownMinutes);

    state.cooldown = await BiliBridge.storageGet(KEYS.cooldown, null);
    updateCooldownUi();
    setInterval(updateCooldownUi, 15000);

    state.statsCache = await BiliBridge.storageGet(KEYS.statsCache, {}) || {};
    state.logs = await BiliBridge.storageGet(KEYS.logs, []) || [];
    $("logsList").textContent = state.logs.join("\n") || "暂无日志";
    state.rollbacks = await BiliBridge.storageGet(KEYS.rollbacks, []) || [];

    const savedAi = await BiliBridge.storageGet(KEYS.ai, null);
    if (savedAi) state.aiSettings = { ...state.aiSettings, ...savedAi };
    $("aiProvider").value = state.aiSettings.provider;
    $("aiModel").value = state.aiSettings.model;
    $("aiApiKey").value = state.aiSettings.apiKey || "";
    $("aiBaseUrl").value = state.aiSettings.baseUrl || "";
    $("aiBaseUrlWrap").classList.toggle("is-hidden", state.aiSettings.provider !== "custom");

    await refreshSession();

    // 导航
    document.querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    $("openLoginBtn").addEventListener("click", openLoginModal);
    $("closeLoginBtn").addEventListener("click", closeLoginModal);
    $("logoutBtn").addEventListener("click", async () => {
      if (!confirm("确认退出当前 B站账号？")) return;
      await BiliBridge.logout();
      await refreshSession();
      showToast("已退出登录");
    });

    // 登录弹窗（支持点击遮罩或 ESC 关闭）
    $("loginModal").addEventListener("click", (e) => {
      if (e.target === $("loginModal")) closeLoginModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("loginModal").classList.contains("is-hidden")) closeLoginModal();
    });
    document.querySelectorAll("[data-login-tab]").forEach((b) => b.addEventListener("click", () => switchLoginTab(b.dataset.loginTab)));
    $("refreshQrBtn").addEventListener("click", loadQrCode);
    $("copyQrUrlBtn").addEventListener("click", async () => {
      if (!state.qrUrl) return;
      await navigator.clipboard.writeText(state.qrUrl).catch(() => {});
      showToast("已复制登录链接");
    });
    $("importCookieBtn").addEventListener("click", async () => {
      const raw = $("cookieInput").value.trim();
      if (!raw) return showToast("请粘贴 Cookie 内容", true);
      try {
        await BiliBridge.importCookie(raw);
        $("cookieInput").value = "";
        closeLoginModal();
        await refreshSession();
        showToast("Cookie 登录成功");
        await addLog(`Cookie 导入登录成功：${state.session?.name || ""}`);
      } catch (err) {
        showToast(err.message || "Cookie 验证失败", true);
      }
    });

    // 清理面板（模式切换 + 自定义扫描数量）
    $("followingPresetBar").addEventListener("click", (e) => {
      const btn = e.target.closest(".preset-chip");
      if (!btn) return;
      applyFollowingPreset(btn.dataset.preset);
    });
    $("scanLimit").addEventListener("change", () => {
      $("customLimitWrap").classList.toggle("is-hidden", $("scanLimit").value !== "custom");
    });
    for (const id of ["followerMin", "followerMax", "inactiveDays", "totalPostsMax", "mutualFilter", "neverPostedInput", "abnormalOnlyInput", "recentPostMax", "ratioMin", "officialFilter", "specialFilter"]) {
      $(id).addEventListener("change", () => {
        document.querySelectorAll("#followingPresetBar .preset-chip").forEach((b) => b.classList.toggle("is-active", b.dataset.preset === "custom"));
        $("presetHint").textContent = FOLLOWING_PRESETS.custom.hint;
      });
    }
    $("cooldownBadge").addEventListener("click", clearCooldown);
    $("scanBtn").addEventListener("click", () => runCleanupScan(false));
    $("restartScanBtn").addEventListener("click", () => runCleanupScan(true));
    $("pauseBtn").addEventListener("click", () => { state.stopRequested = true; });
    $("fanAction").addEventListener("change", renderCandidates);
    $("selectAllBtn").addEventListener("click", () => {
      state.candidates.forEach((c) => state.selected.add(c.mid));
      renderCandidates();
    });
    $("clearSelectBtn").addEventListener("click", () => {
      state.selected.clear();
      renderCandidates();
    });
    $("candidateList").addEventListener("change", (e) => {
      const mid = e.target?.dataset?.mid;
      if (!mid) return;
      if (e.target.checked) state.selected.add(mid);
      else state.selected.delete(mid);
      renderCandidates();
    });
    $("executeCleanupBtn").addEventListener("click", executeCleanupBatch);

    // AI 整理面板
    document.querySelectorAll("[data-ai-mode]").forEach((b) => b.addEventListener("click", () => {
      state.aiMode = b.dataset.aiMode;
      document.querySelectorAll("[data-ai-mode]").forEach((x) => x.classList.toggle("is-active", x.dataset.aiMode === state.aiMode));
      state.aiItems = [];
      state.aiSchemes = [];
      $("aiSchemesCard").classList.add("is-hidden");
      $("aiReviewCard").classList.add("is-hidden");
      $("aiPlanBtn").disabled = true;
      $("aiClassifyBtn").disabled = true;
      $("aiExecuteBtn").disabled = true;
      loadAiSources().catch(() => {});
    }));
    $("aiScanBtn").addEventListener("click", runAiScan);
    $("aiPlanBtn").addEventListener("click", runAiPlan);
    $("aiClassifyBtn").addEventListener("click", runAiClassify);
    $("aiExecuteBtn").addEventListener("click", runAiExecute);
    $("aiStopBtn").addEventListener("click", () => {
      state.stopRequested = true;
      $("aiStatusText").textContent = "正在停止当前任务…";
      showToast("正在停止任务…");
    });
    $("aiCleanInvalidBtn").addEventListener("click", cleanInvalidVideos);
    $("aiSchemesList").addEventListener("click", (e) => {
      const card = e.target.closest("[data-scheme-idx]");
      if (!card) return;
      state.aiSchemeIndex = Number(card.dataset.schemeIdx);
      renderAiSchemes();
    });
    $("aiSelectAllBtn").addEventListener("click", () => {
      state.aiItems.forEach((item) => {
        const id = String(state.aiMode === "favorites" ? item.aid : item.mid);
        if ((state.aiAssignments.get(id)?.category || "待确认") !== "待确认") state.aiSelected.add(id);
      });
      renderAiReview();
    });
    $("aiInvertSelectBtn").addEventListener("click", () => {
      state.aiItems.forEach((item) => {
        const id = String(state.aiMode === "favorites" ? item.aid : item.mid);
        if (state.aiSelected.has(id)) state.aiSelected.delete(id);
        else if ((state.aiAssignments.get(id)?.category || "待确认") !== "待确认") state.aiSelected.add(id);
      });
      renderAiReview();
    });
    $("aiClearSelectBtn").addEventListener("click", () => {
      state.aiSelected.clear();
      renderAiReview();
    });
    $("aiReviewList").addEventListener("change", (e) => {
      const id = e.target?.dataset?.aiId;
      if (id) {
        if (e.target.checked) state.aiSelected.add(id);
        else state.aiSelected.delete(id);
        renderAiReview();
        return;
      }
      const catId = e.target?.dataset?.aiCat;
      if (catId) {
        const nextCat = e.target.value;
        const prev = state.aiAssignments.get(catId) || { reason: "" };
        state.aiAssignments.set(catId, { ...prev, category: nextCat });
        if (nextCat === "待确认") state.aiSelected.delete(catId);
        else state.aiSelected.add(catId);
        renderAiReview();
      }
    });
    $("aiRollbackList").addEventListener("click", async (e) => {
      const runId = e.target?.dataset?.rbRun;
      const delId = e.target?.dataset?.rbDel;
      if (runId) await executeRollback(runId);
      if (delId) {
        state.rollbacks = state.rollbacks.filter((r) => r.id !== delId);
        await BiliBridge.storageSet(KEYS.rollbacks, state.rollbacks);
        renderRollbacks();
      }
    });

    // 全局外部链接拦截（点击用户名/视频标题在系统默认浏览器打开）
    document.addEventListener("click", (e) => {
      const link = e.target.closest("a[data-external]");
      if (!link) return;
      e.preventDefault();
      e.stopPropagation();
      const url = link.dataset.external;
      BiliBridge.openExternal(url).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
    });

    // 8 套主题点击即刻切换
    $("themeGallery").addEventListener("click", async (e) => {
      const btn = e.target.closest(".theme-option");
      if (!btn) return;
      const next = applyTheme(btn.dataset.themeValue);
      await BiliBridge.storageSet(KEYS.theme, next);
      showToast(`已切换主题：${btn.querySelector("strong")?.textContent || next}`);
    });

    // AI 模型列表自动获取
    async function fetchAiModels(silent = false) {
      const provider = $("aiProvider").value;
      const apiKey = $("aiApiKey").value.trim();
      const baseUrl = $("aiBaseUrl").value.trim();
      if (!apiKey && provider !== "ollama" && provider !== "custom") {
        if (!silent) showToast("请先填写 API Key", true);
        return;
      }
      const btn = $("fetchModelsBtn");
      btn.disabled = true;
      btn.textContent = "获取中…";
      $("modelsStatusText").textContent = "正在拉取模型列表…";
      try {
        const models = await BiliBridge.aiListModels({ provider, apiKey, baseUrl });
        const datalist = $("aiModelDatalist");
        const select = $("aiModelSelect");
        datalist.innerHTML = models.map((m) => `<option value="${escapeHtml(m)}"></option>`).join("");
        select.innerHTML = `<option value="">-- 选择已获取的模型（共 ${models.length} 个）--</option>` +
          models.map((m) => `<option value="${escapeHtml(m)}" ${m === $("aiModel").value.trim() ? "selected" : ""}>${escapeHtml(m)}</option>`).join("");
        $("aiModelSelectWrap").classList.remove("is-hidden");
        if (!models.includes($("aiModel").value.trim()) && models.length) {
          $("aiModel").value = models[0];
          select.value = models[0];
        }
        $("modelsStatusText").textContent = `已获取 ${models.length} 个可用模型`;
        if (!silent) showToast(`成功获取 ${models.length} 个模型`);
      } catch (err) {
        $("modelsStatusText").textContent = err.message || "获取模型列表失败";
        if (!silent) showToast(err.message || "获取模型列表失败", true);
      } finally {
        btn.disabled = false;
        btn.textContent = "获取模型";
      }
    }

    // 设置面板
    $("aiProvider").addEventListener("change", () => {
      const p = $("aiProvider").value;
      $("aiBaseUrlWrap").classList.toggle("is-hidden", p !== "custom");
      const defaults = { deepseek: "deepseek-chat", openai: "gpt-4.1-mini", qwen: "qwen-plus", zhipu: "glm-4-flash", moonshot: "moonshot-v1-8k", ollama: "qwen2.5:7b" };
      if (defaults[p]) $("aiModel").value = defaults[p];
      if (p === "ollama" || $("aiApiKey").value.trim()) fetchAiModels(true);
    });
    $("aiApiKey").addEventListener("change", () => {
      if ($("aiApiKey").value.trim()) fetchAiModels(true);
    });
    $("fetchModelsBtn").addEventListener("click", () => fetchAiModels(false));
    $("aiModelSelect").addEventListener("change", () => {
      if ($("aiModelSelect").value) $("aiModel").value = $("aiModelSelect").value;
    });
    $("saveAiBtn").addEventListener("click", async () => {
      state.aiSettings = {
        provider: $("aiProvider").value,
        model: $("aiModel").value.trim(),
        apiKey: $("aiApiKey").value.trim(),
        baseUrl: $("aiBaseUrl").value.trim()
      };
      await BiliBridge.storageSet(KEYS.ai, state.aiSettings);
      showToast("AI 配置已保存");
    });
    $("saveSafetyBtn").addEventListener("click", async () => {
      state.safety = BiliTaskSafety.normalizeSettings({
        profile: $("safetyProfile").value,
        cooldownMinutes: Number($("safetyCooldown").value)
      });
      await BiliBridge.storageSet(KEYS.safety, state.safety);
      showToast("安全设置已保存");
    });
    $("clearLogsBtn").addEventListener("click", async () => {
      state.logs = [];
      $("logsList").textContent = "暂无日志";
      await BiliBridge.storageSet(KEYS.logs, []);
    });
  }

  init().catch((err) => showToast(err.message || "初始化失败", true));
})();
