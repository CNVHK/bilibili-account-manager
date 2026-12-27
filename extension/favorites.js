(() => {
  const AI_ORIGINS = {
    openai: "https://api.openai.com/*",
    deepseek: "https://api.deepseek.com/*",
    zhipu: "https://open.bigmodel.cn/*",
    moonshot: "https://api.moonshot.cn/*",
    qwen: "https://dashscope.aliyuncs.com/*"
  };
  const OLLAMA_ORIGINS = ["http://localhost:11434/*", "http://127.0.0.1:11434/*"];
  const DEFAULT_MODELS = {
    openai: "gpt-4.1-mini",
    deepseek: "deepseek-chat",
    zhipu: "glm-4-flash",
    moonshot: "moonshot-v1-8k",
    qwen: "qwen-plus",
    ollama: "qwen2.5:7b",
    custom: ""
  };
  const FAVORITE_KEYS = {
    ai: "favorites.ai.v1",
    snapshots: "favorites.snapshots.v1",
    baselines: "favorites.baselines.v1",
    scanTask: "favorites.scanTask.v1"
  };
  const INVALID_CATEGORY = "已失效视频";
  const PENDING_CATEGORY = "待确认";

  const favoriteState = {
    folders: [],
    videos: [],
    schemes: [],
    schemeIndex: 0,
    assignments: new Map(),
    categoryFilter: "all",
    selected: new Set(),
    plan: [],
    snapshot: null,
    classifiedInstruction: null,
    running: false,
    pauseRequested: false,
    baseline: null,
    baselineKey: "",
    diff: null,
    sessionMid: "",
    scanTask: null,
    scanPauseRequested: false,
    invalidCleanup: [],
    historyPage: 0,
    reviewPage: 0
  };

  const el = Object.fromEntries([
    "favoriteProviderSelect", "favoriteModelInput", "favoriteCustomUrlInput",
    "favoriteActivity", "favoriteActivityTitle", "favoriteActivityDetail", "favoriteActivityCount", "favoriteActivityFill",
    "favoriteApiKeyInput", "favoriteRememberKeyInput", "favoriteSaveSettingsBtn", "favoriteSourceSelect",
    "favoriteTagsInput", "favoriteScanBtn", "favoriteScanPauseBtn", "favoriteScanRestartBtn", "favoriteScanProgress", "favoriteScanStatus", "favoriteScanPercent", "favoriteScanFill", "favoriteScanCurrent", "favoriteIncrementalModeSelect", "favoriteChangedPolicySelect", "favoriteIncrementalSummary", "favoriteInstructionInput", "favoriteGenerateBtn", "favoriteSetup",
    "favoriteSchemePanel", "favoriteSchemes", "favoriteCategoryEditor", "favoriteBackPromptBtn", "favoriteRegenerateBtn", "favoriteClassifyBtn",
    "favoriteReviewPanel", "favoriteCategoryRail", "favoriteSelectionSummary", "favoriteSelectAllBtn", "favoriteInvertSelectionBtn", "favoriteBatchCategorySelect", "favoriteApplyCategoryBtn", "favoriteMarkPendingBtn", "favoriteReviewBackBtn",
    "favoriteSearchInput", "favoriteReviewBody", "favoriteReviewCount", "favoriteReviewPrevBtn", "favoriteReviewNextBtn", "favoriteReviewPageText", "favoritePreviewBtn", "favoriteExecutionPanel",
    "favoriteExecutionText", "favoriteExportPlanBtn", "favoriteExecuteBtn", "favoritePauseBtn", "favoriteRollbackBtn",
    "favoriteExecPrepare", "favoriteExecCopy", "favoriteExecVerify", "favoriteExecCleanup", "favoriteExecReport",
    "favoriteRollbackProgress", "favoriteRollbackStatus", "favoriteRollbackPercent", "favoriteRollbackFill", "favoriteRollbackCurrent", "favoriteRollbackStats",
    "favoriteHistoryPanel", "favoriteHistoryList",
    "favoriteVideoCount", "favoriteFolderCount", "favoriteChangeCount", "favoriteDestinationCount", "favoriteSnapshotId",
    "favoriteSnapshotTime", "favoriteOperationModeSelect", "favoriteSafetyDescription", "favoriteWaitingCount", "favoriteVerifyingCount", "favoriteVerifiedCount", "favoriteFailedCount"
  ].map((id) => [id, document.getElementById(id)]));

  const steps = [...document.querySelectorAll("[data-favorite-step]")];

  function classifiableVideos() {
    return favoriteState.videos.filter((video) => !video.invalid);
  }

  function invalidVideos() {
    return favoriteState.videos.filter((video) => video.invalid);
  }

  function isReservedCategory(name) {
    return name === INVALID_CATEGORY || name === PENDING_CATEGORY;
  }

  function stepAvailable(name) {
    if (name === "scan") return true;
    if (name === "scheme") return favoriteState.videos.length > 0;
    if (name === "review") {
      return favoriteState.assignments.size > 0
        && favoriteState.classifiedInstruction === el.favoriteInstructionInput.value.trim();
    }
    if (name === "execute") return favoriteState.plan.length > 0;
    return false;
  }

  function setStep(name) {
    const order = ["scan", "scheme", "review", "execute"];
    const index = order.indexOf(name);
    steps.forEach((item, itemIndex) => {
      item.classList.toggle("is-active", itemIndex === index);
      item.classList.toggle("is-done", itemIndex < index);
      const available = stepAvailable(item.dataset.favoriteStep);
      item.classList.toggle("is-available", available);
      item.tabIndex = available && !favoriteState.running ? 0 : -1;
      item.setAttribute("aria-disabled", String(!available || favoriteState.running));
      const status = item.querySelector("small");
      if (status) status.textContent = itemIndex === index ? "进行中" : available ? "可跳转" : "等待上一步";
    });
  }

  function navigateToStep(name) {
    if (favoriteState.running || !stepAvailable(name)) return;
    el.favoriteSetup.classList.add("is-hidden");
    el.favoriteSchemePanel.classList.add("is-hidden");
    el.favoriteReviewPanel.classList.add("is-hidden");
    el.favoriteExecutionPanel.classList.add("is-hidden");
    if (name === "scan") el.favoriteSetup.classList.remove("is-hidden");
    if (name === "scheme") {
      if (favoriteState.schemes.length) el.favoriteSchemePanel.classList.remove("is-hidden");
      else el.favoriteSetup.classList.remove("is-hidden");
    }
    if (name === "review") {
      renderReview();
      el.favoriteReviewPanel.classList.remove("is-hidden");
    }
    if (name === "execute") el.favoriteExecutionPanel.classList.remove("is-hidden");
    setStep(name);
  }

  function setFavoriteBusy(busy, label = "") {
    favoriteState.running = busy;
    el.favoriteScanBtn.disabled = busy;
    el.favoriteSourceSelect.disabled = busy;
    el.favoriteTagsInput.disabled = busy;
    el.favoriteIncrementalModeSelect.disabled = busy;
    el.favoriteChangedPolicySelect.disabled = busy;
    el.favoriteGenerateBtn.disabled = busy || favoriteState.videos.length === 0;
    el.favoriteClassifyBtn.disabled = busy;
    const executableCount = [...favoriteState.selected].filter((aid) => {
      const video = favoriteState.videos.find((item) => item.aid === aid);
      return !video?.invalid && !["待确认", INVALID_CATEGORY].includes(favoriteState.assignments.get(aid)?.category);
    }).length;
    el.favoritePreviewBtn.disabled = busy || executableCount === 0;
    el.favoriteBackPromptBtn.disabled = busy;
    el.favoriteReviewBackBtn.disabled = busy;
    el.favoriteBatchCategorySelect.disabled = busy;
    el.favoriteApplyCategoryBtn.disabled = busy || favoriteState.selected.size === 0 || !el.favoriteBatchCategorySelect.value;
    const activeStep = steps.find((item) => item.classList.contains("is-active"))?.dataset.favoriteStep;
    if (activeStep) setStep(activeStep);
    el.favoriteOperationModeSelect.disabled = busy;
    if (label) el.favoriteExecutionText.textContent = label;
  }

  function updateFavoriteActivity({ state = "running", title, detail = "", current, total } = {}) {
    const determinate = Number.isFinite(current) && Number.isFinite(total) && total > 0;
    const percent = determinate ? Math.max(0, Math.min(100, Math.round((current / total) * 100))) : state === "complete" ? 100 : 0;
    el.favoriteActivity.classList.remove("is-hidden");
    el.favoriteActivity.dataset.state = state;
    el.favoriteActivity.dataset.indeterminate = String(state === "running" && !determinate);
    el.favoriteActivityTitle.textContent = title || "正在处理";
    el.favoriteActivityDetail.textContent = detail || "请保持当前页面打开";
    el.favoriteActivityCount.textContent = determinate ? `${current}/${total} · ${percent}%` : state === "complete" ? "完成" : state === "error" ? "已中断" : "处理中";
    el.favoriteActivityFill.style.width = `${percent}%`;
    el.favoriteActivity.querySelector("[role='progressbar']")?.setAttribute("aria-valuenow", String(percent));
  }

  function setMetric(element, value, unit) {
    element.replaceChildren(document.createTextNode(`${formatNumber(value)} `), createText("small", "", unit));
  }

  function friendlyError(error) {
    const message = String(error?.message || "操作失败");
    if (/412|风控|频率/.test(message)) return "操作过于频繁，已暂停，请稍后重试";
    if (/HTTP\s*\d+/i.test(message)) return "网络请求失败，请检查连接后重试";
    if (/JSON|接口|code=/i.test(message)) return "服务返回异常，请稍后重试或查看操作日志";
    return message;
  }

  async function safetySettings() {
    return BiliTaskSafety.normalizeSettings(await readStorage(BiliTaskSafety.STORAGE_KEY, BiliTaskSafety.DEFAULTS));
  }

  async function safetyBlocked() {
    const cooldown = await readStorage("taskSafety.cooldown.v1", null);
    const remaining = BiliTaskSafety.remainingCooldown(cooldown);
    if (!remaining) return false;
    showToast(`批量操作仍在冷却，请等待 ${BiliTaskSafety.formatDuration(remaining)}`, true);
    return true;
  }

  async function pauseForRisk(error) {
    const cooldown = BiliTaskSafety.createCooldown(await safetySettings(), error?.message);
    await writeStorage("taskSafety.cooldown.v1", cooldown);
    window.dispatchEvent(new CustomEvent("safety:changed"));
  }

  async function waitForSafePace(completedCount) {
    const pacing = BiliTaskSafety.nextDelay(await safetySettings(), completedCount);
    await BiliTaskSafety.sleep(pacing.delay);
  }

  function formatVideoDuration(seconds) {
    const value = Math.max(0, Number(seconds || 0));
    const minutes = Math.floor(value / 60);
    const remain = Math.floor(value % 60);
    return `${minutes}:${String(remain).padStart(2, "0")}`;
  }

  function compactVideo(video) {
    return {
      aid: video.aid,
      title: video.title,
      intro: String(video.intro || "").slice(0, 120),
      tags: video.tags || [],
      partition: video.tname || "",
      uploader: video.upper?.name || "",
      duration: video.duration
    };
  }

  function scanScope() {
    return el.favoriteSourceSelect.value === "all" ? "all" : `folder:${el.favoriteSourceSelect.value}`;
  }

  function incrementalEnabled() {
    return el.favoriteIncrementalModeSelect.value === "incremental";
  }

  function shouldAnalyzeVideo(video) {
    if (video.invalid) return false;
    if (!incrementalEnabled() || !favoriteState.baseline) return true;
    if (video.incrementalStatus === "added") return true;
    return video.incrementalStatus === "changed" && el.favoriteChangedPolicySelect.value === "reanalyze";
  }

  function analysisVideos() {
    return favoriteState.videos.filter(shouldAnalyzeVideo);
  }

  async function loadFavoriteBaseline(uid, scope) {
    const baselines = await readStorage(FAVORITE_KEYS.baselines, {});
    const key = BiliIncremental.baselineKey(uid, scope);
    favoriteState.baselineKey = key;
    favoriteState.baseline = baselines[key] || null;
    return favoriteState.baseline;
  }

  async function saveFavoriteBaseline() {
    if (!favoriteState.sessionMid || !favoriteState.baselineKey || !favoriteState.videos.length || !favoriteState.assignments.size) return;
    const settings = await readAiSettings();
    const scheme = favoriteState.schemes[favoriteState.schemeIndex] || favoriteState.baseline?.scheme || null;
    const baseline = BiliIncremental.createBaseline({
      uid: favoriteState.sessionMid,
      scope: scanScope(),
      videos: favoriteState.videos,
      assignments: favoriteState.assignments,
      scheme,
      instruction: el.favoriteInstructionInput.value.trim(),
      provider: settings.provider,
      model: settings.model,
      schemeVersion: Number(favoriteState.baseline?.schemeVersion || 0) + 1
    });
    const baselines = await readStorage(FAVORITE_KEYS.baselines, {});
    baselines[favoriteState.baselineKey] = baseline;
    await writeStorage(FAVORITE_KEYS.baselines, baselines);
    favoriteState.baseline = baseline;
  }

  async function invalidateFavoriteBaseline() {
    if (!favoriteState.baselineKey) return;
    const baselines = await readStorage(FAVORITE_KEYS.baselines, {});
    delete baselines[favoriteState.baselineKey];
    await writeStorage(FAVORITE_KEYS.baselines, baselines);
    favoriteState.baseline = null;
  }

  function applyIncrementalDiff() {
    const result = BiliIncremental.compare(favoriteState.videos, incrementalEnabled() ? favoriteState.baseline : null);
    favoriteState.diff = result;
    for (const video of favoriteState.videos) {
      video.incrementalStatus = result.statuses.get(String(video.aid));
      const previous = favoriteState.baseline?.items?.[String(video.aid)];
      const reuseChanged = video.incrementalStatus === "changed" && el.favoriteChangedPolicySelect.value === "reuse";
      if (previous && (video.incrementalStatus === "reused" || reuseChanged)) {
        favoriteState.assignments.set(video.aid, {
          category: previous.category || PENDING_CATEGORY,
          confidence: 1,
          reason: video.incrementalStatus === "reused" ? "沿用上次已确认分类" : "资料有变化，按用户选择沿用上次分类",
          targetFolderId: Number(previous.targetFolderId || 0) || null
        });
      }
    }
    const { added, changed, reused, removed, invalid } = result.counts;
    el.favoriteIncrementalSummary.textContent = favoriteState.baseline
      ? `新增 ${added} · 待重新分析 ${changed} · 已整理 ${reused} · 失效 ${invalid} · 已移除 ${removed}`
      : `首次基线 · 待分析 ${added} · 失效 ${invalid}`;
  }

  function matchExistingFolder(category) {
    const folders = favoriteState.folders.filter((folder) => Number(folder.id) > 0);
    const rawId = Number(category?.existingFolderId || category?.targetFolderId || 0);
    const byId = folders.find((folder) => Number(folder.id) === rawId);
    const confidence = Number(category?.matchConfidence);
    if (byId && (!Number.isFinite(confidence) || confidence >= 0.75)) {
      return { folder: byId, confidence: Number.isFinite(confidence) ? confidence : 1, reason: String(category?.matchReason || "AI 返回了有效收藏夹 ID") };
    }
    const title = String(category?.existingFolderTitle || category?.name || "").trim().toLocaleLowerCase();
    if (!title) return null;
    const byTitle = folders.find((folder) => String(folder.title || "").trim().toLocaleLowerCase() === title);
    if (byTitle && (!Number.isFinite(confidence) || confidence >= 0.75)) {
      return { folder: byTitle, confidence: Number.isFinite(confidence) ? confidence : 0.9, reason: String(category?.matchReason || "名称精确匹配现有收藏夹") };
    }
    return null;
  }

  function normalizeCategory(category, index) {
    const name = String(category?.name || `分类 ${index + 1}`).trim().slice(0, 20);
    const reserved = isReservedCategory(name);
    const match = reserved ? null : matchExistingFolder(category);
    return {
      name,
      description: String(category?.description || "").trim().slice(0, 100),
      targetFolderId: match ? Number(match.folder.id) : null,
      matchConfidence: match?.confidence || 0,
      matchReason: match?.reason || "未确认对应的现有收藏夹"
    };
  }

  function normalizeSchemes(payload) {
    const raw = BiliAiSchema.extractSchemes(payload);
    const schemes = raw.slice(0, 3).map((scheme, index) => {
      const normalized = BiliAiSchema.normalizeSchemeSource(scheme, index);
      return {
        name: String(normalized.name || `整理方案 ${index + 1}`).slice(0, 20),
        description: String(normalized.description || "").slice(0, 120),
        categories: normalized.categories.map(normalizeCategory).slice(0, 30)
      };
    }).filter((scheme) => scheme.categories.length >= 1);
    if (!schemes.length) throw new Error("AI 没有生成可用的分类方案");
    for (const scheme of schemes) {
      if (invalidVideos().length && !scheme.categories.some((category) => category.name === INVALID_CATEGORY)) {
        scheme.categories.unshift({ name: INVALID_CATEGORY, description: "由 B站收藏接口自动识别，不交给 AI 判断", targetFolderId: null });
      }
      if (!scheme.categories.some((category) => category.name === PENDING_CATEGORY)) {
        scheme.categories.push({ name: PENDING_CATEGORY, description: "低置信度或无法明确归类的内容" });
      }
    }
    return schemes;
  }

  async function readAiSettings() {
    const saved = await readStorage(FAVORITE_KEYS.ai, {});
    const sessionKey = sessionStorage.getItem("favorites.ai.key") || "";
    return {
      provider: saved.provider || "openai",
      model: saved.model || "gpt-4.1-mini",
      apiKey: sessionKey || saved.apiKey || "",
      remember: Boolean(saved.apiKey),
      customBaseUrl: saved.customBaseUrl || ""
    };
  }

  function updateProviderFields() {
    el.favoriteCustomUrlInput.closest("label").classList.toggle("is-hidden", el.favoriteProviderSelect.value !== "custom");
  }

  async function saveAiSettings() {
    const provider = el.favoriteProviderSelect.value;
    const model = el.favoriteModelInput.value.trim();
    const apiKey = el.favoriteApiKeyInput.value.trim();
    const customBaseUrl = el.favoriteCustomUrlInput.value.trim();
    const keyOptional = provider === "ollama" || provider === "custom";
    if (!model) {
      showToast("请填写模型名称", true);
      return false;
    }
    if (!apiKey && !keyOptional) {
      showToast("请填写访问密钥", true);
      return false;
    }
    let origins;
    if (provider === "custom") {
      if (!customBaseUrl) {
        showToast("请填写自定义接口地址", true);
        return false;
      }
      let parsed;
      try {
        parsed = new URL(customBaseUrl);
      } catch (_error) {
        showToast("接口地址格式不正确", true);
        return false;
      }
      if (!["http:", "https:"].includes(parsed.protocol)) {
        showToast("接口地址必须以 http:// 或 https:// 开头", true);
        return false;
      }
      origins = [`${parsed.protocol}//${parsed.host}/*`];
    } else {
      origins = provider === "ollama" ? OLLAMA_ORIGINS : [AI_ORIGINS[provider]];
    }
    if (!await chrome.permissions.contains({ origins })) {
      const granted = await chrome.permissions.request({ origins });
      if (!granted) {
        showToast("需要允许访问所选 AI 服务", true);
        return false;
      }
    }
    sessionStorage.setItem("favorites.ai.key", apiKey);
    await writeStorage(FAVORITE_KEYS.ai, {
      provider,
      model,
      customBaseUrl: provider === "custom" ? customBaseUrl : "",
      apiKey: el.favoriteRememberKeyInput.checked ? apiKey : ""
    });
    showToast("AI 设置已保存");
    return true;
  }

  async function callAi(messages) {
    const settings = await readAiSettings();
    if (!settings.apiKey) {
      await openSettings();
      throw new Error("请先配置 AI 服务");
    }
    return sendToBili("requestAi", {
      provider: settings.provider,
      model: settings.model,
      apiKey: settings.apiKey,
      baseUrl: settings.customBaseUrl,
      messages
    });
  }

  function updateSourceOptions() {
    const selected = el.favoriteSourceSelect.value;
    el.favoriteSourceSelect.replaceChildren(new Option("全部收藏夹", "all"));
    for (const folder of favoriteState.folders) {
      el.favoriteSourceSelect.appendChild(new Option(`${folder.title}（${folder.mediaCount}）`, String(folder.id)));
    }
    if ([...el.favoriteSourceSelect.options].some((option) => option.value === selected)) el.favoriteSourceSelect.value = selected;
  }

  async function loadFolders() {
    favoriteState.folders = await sendToBili("getFavoriteFolders");
    updateSourceOptions();
    return favoriteState.folders;
  }

  function renderFavoriteScanProgress(task = favoriteState.scanTask) {
    if (!task) {
      el.favoriteScanProgress.classList.add("is-hidden");
      return;
    }
    const total = task.phase === "tags" ? Number(task.tagTotal || 0) : Number(task.resourceTotal || 0);
    const completed = task.phase === "tags" ? Number(task.tagCompleted || 0) : Number(task.resourceRead || 0);
    const percent = task.status === "complete" ? 100 : total ? Math.min(99, Math.round((completed / total) * 100)) : 0;
    const statusNames = { running: "正在扫描", paused: "扫描已暂停", failed: "扫描中断", complete: "扫描完成" };
    el.favoriteScanProgress.classList.remove("is-hidden");
    el.favoriteScanStatus.textContent = statusNames[task.status] || "准备扫描";
    el.favoriteScanPercent.textContent = `${percent}%`;
    el.favoriteScanFill.style.width = `${percent}%`;
    el.favoriteScanFill.parentElement.setAttribute("aria-valuenow", String(percent));
    el.favoriteScanCurrent.textContent = task.current || `已读取 ${task.videos?.length || 0} 个视频`;
    const resumable = ["paused", "failed"].includes(task.status);
    el.favoriteScanBtn.textContent = resumable ? "继续扫描" : task.status === "complete" ? "重新扫描收藏夹" : "正在扫描";
    el.favoriteScanRestartBtn.classList.toggle("is-hidden", !resumable);
  }

  async function persistFavoriteScanTask() {
    if (!favoriteState.scanTask) return;
    favoriteState.scanTask.updatedAt = Date.now();
    await writeStorage(FAVORITE_KEYS.scanTask, favoriteState.scanTask);
    renderFavoriteScanProgress();
  }

  async function pauseFavoriteScan(current) {
    favoriteState.scanTask.status = "paused";
    favoriteState.scanTask.current = current || "已保存当前扫描进度";
    favoriteState.scanTask.videos = favoriteState.videos;
    await persistFavoriteScanTask();
    showToast("收藏扫描已暂停，刷新页面后仍可继续");
  }

  function resetFavoriteScanState() {
    favoriteState.videos = [];
    favoriteState.assignments.clear();
    favoriteState.selected.clear();
    favoriteState.schemes = [];
    favoriteState.plan = [];
    favoriteState.classifiedInstruction = null;
    favoriteState.baseline = null;
    favoriteState.diff = null;
  }

  async function scanFavorites({ restart = false } = {}) {
    if (favoriteState.running) return;
    setFavoriteBusy(true);
    setStep("scan");
    favoriteState.scanPauseRequested = false;
    el.favoriteScanPauseBtn.disabled = false;
    el.favoriteScanPauseBtn.textContent = "暂停扫描";
    try {
      const session = await sendToBili("getSession");
      favoriteState.sessionMid = String(session.mid);
      const folders = await loadFolders();
      const saved = await readStorage(FAVORITE_KEYS.scanTask, null);
      if (!restart && saved && ["paused", "failed"].includes(saved.status) && saved.uid === favoriteState.sessionMid && saved.selectedId && [...el.favoriteSourceSelect.options].some((option) => option.value === String(saved.selectedId))) {
        el.favoriteSourceSelect.value = String(saved.selectedId);
        el.favoriteIncrementalModeSelect.value = saved.incrementalMode || "incremental";
        el.favoriteChangedPolicySelect.value = saved.changedPolicy || "reanalyze";
        el.favoriteTagsInput.checked = saved.includeTags !== false;
      }
      const selectedId = el.favoriteSourceSelect.value;
      const scope = scanScope();
      const targets = selectedId === "all" ? folders : folders.filter((folder) => String(folder.id) === selectedId);
      if (!targets.length) throw new Error("当前扫描范围没有可读取的收藏夹");
      await loadFavoriteBaseline(favoriteState.sessionMid, scope);
      const canResume = !restart && saved && ["paused", "failed"].includes(saved.status) && saved.uid === favoriteState.sessionMid && saved.scope === scope;
      resetFavoriteScanState();
      favoriteState.sessionMid = String(session.mid);
      await loadFavoriteBaseline(favoriteState.sessionMid, scope);
      favoriteState.scanTask = canResume ? saved : {
        id: crypto.randomUUID(), uid: favoriteState.sessionMid, scope, selectedId, status: "running", phase: "resources",
        incrementalMode: el.favoriteIncrementalModeSelect.value, changedPolicy: el.favoriteChangedPolicySelect.value, includeTags: el.favoriteTagsInput.checked,
        nextFolderIndex: 0, nextPage: 1, resourceRead: 0, resourceTotal: targets.reduce((sum, folder) => sum + Number(folder.mediaCount || 0), 0),
        tagCompleted: 0, tagTotal: 0, completedTagAids: [], videos: [], createdAt: Date.now(), current: "正在准备收藏夹列表"
      };
      favoriteState.scanTask.status = "running";
      favoriteState.videos = Array.isArray(favoriteState.scanTask.videos) ? favoriteState.scanTask.videos : [];
      const byAid = new Map(favoriteState.videos.map((video) => [Number(video.aid), video]));
      await persistFavoriteScanTask();

      if (favoriteState.scanTask.phase === "resources") {
        for (let folderIndex = Number(favoriteState.scanTask.nextFolderIndex || 0); folderIndex < targets.length; folderIndex += 1) {
          const folder = targets[folderIndex];
          let page = folderIndex === Number(favoriteState.scanTask.nextFolderIndex || 0) ? Number(favoriteState.scanTask.nextPage || 1) : 1;
          let hasMore = true;
          while (hasMore) {
            favoriteState.scanTask.current = `读取收藏夹 ${folderIndex + 1}/${targets.length} · ${folder.title} · 第 ${page} 页`;
            renderFavoriteScanProgress();
            const data = await sendToBili("getFavoriteResources", { mediaId: folder.id, page, pageSize: 40 });
            for (const media of data.list) {
              const existing = byAid.get(Number(media.aid));
              if (existing) {
                if (!existing.originalFolderIds.includes(folder.id)) existing.originalFolderIds.push(folder.id);
                if (!existing.originalFolderTitles.includes(folder.title)) existing.originalFolderTitles.push(folder.title);
                if (media.invalid) Object.assign(existing, { invalid: true, invalidReason: media.invalidReason });
              } else {
                byAid.set(Number(media.aid), { ...media, originalFolderIds: [folder.id], originalFolderTitles: [folder.title], tags: [], selected: false, status: "scanned" });
              }
            }
            favoriteState.videos = [...byAid.values()];
            favoriteState.scanTask.videos = favoriteState.videos;
            favoriteState.scanTask.resourceRead += data.list.length;
            hasMore = Boolean(data.hasMore);
            favoriteState.scanTask.nextFolderIndex = hasMore ? folderIndex : folderIndex + 1;
            favoriteState.scanTask.nextPage = hasMore ? page + 1 : 1;
            setMetric(el.favoriteVideoCount, favoriteState.videos.length, "个视频");
            await persistFavoriteScanTask();
            if (favoriteState.scanPauseRequested) {
              await pauseFavoriteScan(`停在 ${folder.title} · 下一页 ${favoriteState.scanTask.nextPage}`);
              return;
            }
            page += 1;
            if (hasMore) await sleep(260);
          }
        }
        favoriteState.scanTask.phase = "tags";
        favoriteState.scanTask.current = "收藏列表读取完成，正在准备标签补查";
        await persistFavoriteScanTask();
      }

      const invalid = invalidVideos();
      setMetric(el.favoriteVideoCount, favoriteState.videos.length, "个视频");
      el.favoriteFolderCount.textContent = `来自 ${targets.length} 个收藏夹${invalid.length ? ` · 已识别 ${invalid.length} 个失效` : ""}`;
      const tagTargets = classifiableVideos().filter((video) => BiliIncremental.shouldRefreshTags(video, incrementalEnabled() ? favoriteState.baseline : null));
      for (const video of classifiableVideos()) if (!tagTargets.includes(video)) BiliIncremental.reuseTags(video, favoriteState.baseline);
      const completedTagAids = new Set((favoriteState.scanTask.completedTagAids || []).map(String));
      favoriteState.scanTask.tagTotal = el.favoriteTagsInput.checked ? tagTargets.length : 0;
      favoriteState.scanTask.tagCompleted = el.favoriteTagsInput.checked ? completedTagAids.size : 0;
      await persistFavoriteScanTask();
      if (el.favoriteTagsInput.checked) {
        for (const video of tagTargets) {
          if (completedTagAids.has(String(video.aid))) continue;
          favoriteState.scanTask.current = `补充标签 ${favoriteState.scanTask.tagCompleted + 1}/${favoriteState.scanTask.tagTotal} · ${video.title}`;
          renderFavoriteScanProgress();
          try { video.tags = await sendToBili("getVideoTags", { aid: video.aid, bvid: video.bvid }); } catch (_error) { video.tags = []; }
          video.tagsCheckedAt = Date.now();
          completedTagAids.add(String(video.aid));
          favoriteState.scanTask.completedTagAids = [...completedTagAids];
          favoriteState.scanTask.tagCompleted = completedTagAids.size;
          favoriteState.scanTask.videos = favoriteState.videos;
          await persistFavoriteScanTask();
          if (favoriteState.scanPauseRequested) {
            await pauseFavoriteScan(`标签补查已完成 ${completedTagAids.size}/${tagTargets.length}`);
            return;
          }
          await sleep(180);
        }
      }

      applyIncrementalDiff();
      const hasReusableScheme = incrementalEnabled() && Boolean(favoriteState.baseline?.scheme);
      el.favoriteGenerateBtn.disabled = favoriteState.videos.length === 0 || (analysisVideos().length === 0 && !invalid.length && !hasReusableScheme);
      el.favoriteGenerateBtn.textContent = hasReusableScheme ? (analysisVideos().length ? "复用上次方案并分析增量" : "查看上次分类方案") : "生成分类方案";
      if (favoriteState.baseline?.instruction && !el.favoriteInstructionInput.value.trim()) el.favoriteInstructionInput.value = favoriteState.baseline.instruction;
      favoriteState.scanTask.status = "complete";
      favoriteState.scanTask.current = `完成 · ${favoriteState.videos.length} 个视频 · ${el.favoriteIncrementalSummary.textContent}`;
      favoriteState.scanTask.videos = favoriteState.videos;
      await persistFavoriteScanTask();
      setStep("scheme");
      await addLog("收藏扫描", `扫描完成：${favoriteState.videos.length} 个视频，${targets.length} 个收藏夹；${el.favoriteIncrementalSummary.textContent}`, invalid.length ? { invalidCount: invalid.length, invalidAids: invalid.slice(0, 50).map((video) => video.aid) } : {});
      showToast(`已扫描 ${favoriteState.videos.length} 个收藏视频${invalid.length ? `，识别 ${invalid.length} 个已失效` : ""}`);
    } catch (error) {
      if (favoriteState.scanTask) {
        favoriteState.scanTask.status = "failed";
        favoriteState.scanTask.current = `扫描中断：${friendlyError(error)}`;
        favoriteState.scanTask.videos = favoriteState.videos;
        await persistFavoriteScanTask().catch(() => {});
      }
      showToast(`收藏扫描失败：${friendlyError(error)}`, true);
      await addLog("收藏扫描", error.message, { code: error.code }, "error");
    } finally {
      setFavoriteBusy(false);
      el.favoriteScanPauseBtn.disabled = true;
      if (favoriteState.scanTask?.status !== "complete") el.favoriteGenerateBtn.disabled = true;
      renderFavoriteScanProgress();
    }
  }

  async function restoreFavoriteScanTask() {
    const saved = await readStorage(FAVORITE_KEYS.scanTask, null);
    const task = BiliIncremental.recoverScanTask(saved);
    if (!task) return;
    if (saved.status === "running") {
      await writeStorage(FAVORITE_KEYS.scanTask, task);
    }
    favoriteState.scanTask = task;
    el.favoriteIncrementalModeSelect.value = task.incrementalMode || "incremental";
    el.favoriteChangedPolicySelect.value = task.changedPolicy || "reanalyze";
    el.favoriteTagsInput.checked = task.includeTags !== false;
    if (["paused", "failed"].includes(task.status)) {
      favoriteState.videos = Array.isArray(task.videos) ? task.videos : [];
      setMetric(el.favoriteVideoCount, favoriteState.videos.length, "个视频");
      el.favoriteFolderCount.textContent = `已保存 ${favoriteState.videos.length} 个视频的扫描进度`;
      el.favoriteGenerateBtn.disabled = true;
    }
    renderFavoriteScanProgress(task);
  }

  async function generateSchemes() {
    if (!favoriteState.videos.length) return;
    const reusableScheme = incrementalEnabled() && favoriteState.baseline?.scheme;
    setFavoriteBusy(true);
    setStep("scheme");
    updateFavoriteActivity({ title: "正在理解收藏内容", detail: `结合 ${favoriteState.folders.length} 个现有收藏夹生成整理结构` });
    el.favoriteGenerateBtn.textContent = "AI 正在分析内容分布…";
    el.favoriteRegenerateBtn.disabled = true;
    el.favoriteRegenerateBtn.textContent = "正在重新生成…";
    try {
      const instruction = el.favoriteInstructionInput.value.trim() || "按照视频内容主题和使用场景合理整理，相近内容适当合并，难以判断的内容放入待确认。";
      if (reusableScheme) {
        favoriteState.schemes = [{
          ...structuredClone(favoriteState.baseline.scheme),
          categories: favoriteState.baseline.scheme.categories.map(normalizeCategory)
        }];
        favoriteState.schemeIndex = 0;
        favoriteState.plan = [];
        favoriteState.classifiedInstruction = null;
        renderSchemes();
        el.favoriteSetup.classList.add("is-hidden");
        el.favoriteSchemePanel.classList.remove("is-hidden");
        updateFavoriteActivity({ state: "complete", title: "已复用上次分类方案", detail: `${analysisVideos().length} 个新增或变化视频等待分类` });
        showToast(`已复用上次分类方案，仅 ${analysisVideos().length} 个新增或变化视频需要 AI 判断`);
        return;
      }
      const compact = analysisVideos().map(compactVideo);
      const existingFolders = favoriteState.folders.map((folder) => ({
        id: Number(folder.id),
        title: String(folder.title || ""),
        mediaCount: Number(folder.mediaCount || 0)
      }));
      if (!compact.length) {
        favoriteState.schemes = [{
          name: "失效内容整理",
          description: "当前范围只包含已失效视频，无需调用 AI。",
          categories: [
            { name: INVALID_CATEGORY, description: "由 B站收藏接口自动识别", targetFolderId: null },
            { name: PENDING_CATEGORY, description: "保留给需要人工确认的内容", targetFolderId: null }
          ]
        }];
        favoriteState.schemeIndex = 0;
        favoriteState.assignments.clear();
        favoriteState.selected.clear();
        favoriteState.plan = [];
        favoriteState.classifiedInstruction = null;
        renderSchemes();
        el.favoriteSetup.classList.add("is-hidden");
        el.favoriteSchemePanel.classList.remove("is-hidden");
        updateFavoriteActivity({ state: "complete", title: "失效内容识别完成", detail: `${invalidVideos().length} 个失效视频已单独归类` });
        showToast(`已自动识别 ${invalidVideos().length} 个失效视频，无需调用 AI`);
        return;
      }
      const chunks = [];
      for (let index = 0; index < compact.length; index += 100) chunks.push(compact.slice(index, index + 100));
      const partials = [];
      for (let index = 0; index < chunks.length; index += 1) {
        el.favoriteGenerateBtn.textContent = `分析内容分布 ${index + 1}/${chunks.length}`;
        updateFavoriteActivity({ title: "AI 正在分析内容分布", detail: `第 ${index + 1} 批 · 正在归纳主题与现有收藏夹的对应关系`, current: index, total: chunks.length + 1 });
        partials.push(await callAi([
          { role: "system", content: "你是收藏夹信息架构助手。只返回 JSON：{categories:[{name,description,existingFolderId,existingFolderTitle,matchConfidence,matchReason}],observations:[string]}。优先复用用户已有收藏夹：只有语义明确一致时才填写 existingFolderId；不确定时留空，不要猜测。根据视频元数据归纳候选主题，避免机械分类和过度细分。" },
          { role: "user", content: `用户要求：${instruction}\n已有收藏夹目录：${JSON.stringify(existingFolders)}\n本批视频：${JSON.stringify(chunks[index])}` }
        ]));
      }
      el.favoriteGenerateBtn.textContent = "正在合并并生成三套方案…";
      updateFavoriteActivity({ title: "正在生成整理方案", detail: "合并各批分析结果，并校验现有收藏夹目标", current: chunks.length, total: chunks.length + 1 });
      const result = await callAi([
        { role: "system", content: "你是信息架构专家。只返回严格 JSON：{schemes:[{name,description,categories:[{name,description,existingFolderId,existingFolderTitle,matchConfidence,matchReason}]}]}。必须给出3套有明显侧重点差异、但都遵守用户要求的自适应方案。优先复用已有收藏夹，只有明确匹配才返回对应 ID；不确定则留空并放入待确认。分类不是固定的粗中细档。每套都加入“待确认”，分类名不超过10字。" },
        { role: "user", content: `用户要求：${instruction}\n已有收藏夹目录：${JSON.stringify(existingFolders)}\n视频总数：${compact.length}\n分批观察：${JSON.stringify(partials)}` }
      ]);
      favoriteState.schemes = normalizeSchemes(result);
      favoriteState.schemeIndex = 0;
      favoriteState.assignments.clear();
      favoriteState.selected.clear();
      favoriteState.plan = [];
      favoriteState.classifiedInstruction = null;
      renderSchemes();
      el.favoriteSetup.classList.add("is-hidden");
      el.favoriteSchemePanel.classList.remove("is-hidden");
      updateFavoriteActivity({ state: "complete", title: "分类方案已生成", detail: "已生成三套方案，可调整分类名称和实际存入位置", current: chunks.length + 1, total: chunks.length + 1 });
      showToast("已生成三套可编辑分类方案");
    } catch (error) {
      updateFavoriteActivity({ state: "error", title: "方案生成中断", detail: friendlyError(error) });
      showToast(friendlyError(error), true);
    } finally {
      setFavoriteBusy(false);
      el.favoriteGenerateBtn.textContent = "生成分类方案";
      el.favoriteRegenerateBtn.disabled = false;
      el.favoriteRegenerateBtn.textContent = "按当前要求重新生成";
    }
  }

  function renderSchemes() {
    el.favoriteSchemes.replaceChildren();
    favoriteState.schemes.forEach((scheme, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `scheme-option${index === favoriteState.schemeIndex ? " is-selected" : ""}`;
      const title = document.createElement("h4");
      title.textContent = `${scheme.name} · ${scheme.categories.filter((category) => !isReservedCategory(category.name)).length} 类`;
      const description = document.createElement("p");
      description.textContent = scheme.description;
      const tags = document.createElement("div");
      tags.className = "scheme-tags";
      scheme.categories.slice(0, 4).forEach((category) => tags.appendChild(createText("span", "", category.name)));
      card.append(title, description, tags);
      card.addEventListener("click", () => { favoriteState.schemeIndex = index; renderSchemes(); });
      el.favoriteSchemes.appendChild(card);
    });
    renderCategoryEditor();
  }

  function removeCategory(scheme, category) {
    if (isReservedCategory(category.name)) {
      showToast(category.name === INVALID_CATEGORY ? "失效视频分类由扫描结果自动维护" : "“待确认”用于接住无法判断的内容，不能删除", true);
      return;
    }
    const regularCount = scheme.categories.filter((item) => !isReservedCategory(item.name)).length;
    if (regularCount <= 1) {
      showToast("至少保留一个可执行分类", true);
      return;
    }
    const removedName = category.name;
    scheme.categories = scheme.categories.filter((item) => item !== category);
    for (const [aid, assignment] of favoriteState.assignments) {
      if (assignment.category !== removedName) continue;
      favoriteState.assignments.set(aid, {
        ...assignment,
        category: "待确认",
        confidence: 0,
        reason: "原分类已删除，请重新确认"
      });
      favoriteState.selected.delete(aid);
    }
    renderSchemes();
    showToast(`已删除分类“${removedName}”`);
  }

  function renderCategoryEditor() {
    el.favoriteCategoryEditor.replaceChildren();
    const scheme = favoriteState.schemes[favoriteState.schemeIndex];
    if (!scheme) return;
    const header = document.createElement("div");
    header.className = "category-edit-header";
    header.append(createText("span", "", "分类名称"), createText("span", "", "分类说明"), createText("span", "", "实际存入收藏夹"), createText("span", "", "操作"));
    el.favoriteCategoryEditor.appendChild(header);
    scheme.categories.forEach((category, index) => {
      const row = document.createElement("div");
      row.className = "category-edit-row";
      const name = document.createElement("input");
      name.value = category.name;
      name.maxLength = 20;
      name.disabled = isReservedCategory(category.name);
      name.addEventListener("input", () => { category.name = name.value.trim() || `分类 ${index + 1}`; });
      const description = document.createElement("input");
      description.value = category.description;
      description.maxLength = 100;
      description.addEventListener("input", () => { category.description = description.value.trim(); });
      const destination = document.createElement("select");
      destination.setAttribute("aria-label", `${category.name}的存入位置`);
      destination.appendChild(new Option("新建分类收藏夹", "new"));
      for (const folder of favoriteState.folders) destination.appendChild(new Option(`现有 · ${folder.title}`, String(folder.id)));
      destination.value = category.targetFolderId ? String(category.targetFolderId) : "new";
      destination.disabled = isReservedCategory(category.name);
      if (category.name === INVALID_CATEGORY) destination.options[0].textContent = "执行前询问是否删除";
      destination.className = `destination-select ${category.targetFolderId ? "is-existing" : "is-new"}`;
      destination.addEventListener("change", () => {
        category.targetFolderId = destination.value === "new" ? null : Number(destination.value);
        destination.classList.toggle("is-existing", Boolean(category.targetFolderId));
        destination.classList.toggle("is-new", !category.targetFolderId);
      });
      const actions = document.createElement("div");
      actions.className = "category-edit-actions";
      const removeButton = createText("button", "category-delete-btn", category.name === PENDING_CATEGORY ? "保留兜底" : category.name === INVALID_CATEGORY ? "自动识别" : "删除");
      removeButton.type = "button";
      const regularCount = scheme.categories.filter((item) => !isReservedCategory(item.name)).length;
      removeButton.disabled = isReservedCategory(category.name) || regularCount <= 1;
      removeButton.title = category.name === PENDING_CATEGORY
        ? "待确认用于接住 AI 无法判断的内容"
        : category.name === INVALID_CATEGORY
          ? "由收藏扫描自动维护"
        : regularCount <= 1 ? "至少保留一个可执行分类" : `删除分类“${category.name}”`;
      removeButton.setAttribute("aria-label", removeButton.title);
      removeButton.addEventListener("click", () => removeCategory(scheme, category));
      actions.appendChild(removeButton);
      row.append(name, description, destination, actions);
      el.favoriteCategoryEditor.appendChild(row);
    });
  }

  async function classifyVideos() {
    const scheme = favoriteState.schemes[favoriteState.schemeIndex];
    if (!scheme) return;
    const initialTargets = analysisVideos();
    setFavoriteBusy(true);
    favoriteState.selected.clear();
    updateFavoriteActivity({ title: "AI 正在逐项分类", detail: `准备分析 ${initialTargets.length} 个视频`, current: 0, total: Math.max(initialTargets.length, 1) });
    try {
      const eligibleVideos = analysisVideos();
      const batches = [];
      for (let index = 0; index < eligibleVideos.length; index += 35) batches.push(eligibleVideos.slice(index, index + 35));
      for (let index = 0; index < batches.length; index += 1) {
        el.favoriteClassifyBtn.textContent = `分类 ${index + 1}/${batches.length}`;
        const completedBefore = batches.slice(0, index).reduce((sum, batch) => sum + batch.length, 0);
        updateFavoriteActivity({ title: "AI 正在逐项分类", detail: `第 ${index + 1}/${batches.length} 批 · 判断视频所属类别`, current: completedBefore, total: eligibleVideos.length });
        const result = await callAi([
          { role: "system", content: "你是视频分类助手。只返回严格 JSON：{items:[{aid,category,confidence,reason}]}。category 必须来自给定分类。confidence 为0到1。模糊或低于0.7时放入待确认。reason不超过28字。每个视频必须且只能返回一次。" },
          { role: "user", content: `分类定义：${JSON.stringify(scheme.categories)}\n视频：${JSON.stringify(batches[index].map(compactVideo))}` }
        ]);
        const rows = Array.isArray(result?.items) ? result.items : [];
        for (const row of rows) {
          const valid = scheme.categories.some((category) => category.name === row.category);
          const confidence = Math.max(0, Math.min(1, Number(row.confidence || 0)));
          favoriteState.assignments.set(Number(row.aid), {
            category: valid && confidence >= 0.7 ? row.category : "待确认",
            confidence,
            reason: String(row.reason || "信息不足，建议人工确认").slice(0, 56)
          });
        }
        updateFavoriteActivity({ title: "AI 正在逐项分类", detail: `第 ${index + 1}/${batches.length} 批已完成`, current: completedBefore + batches[index].length, total: eligibleVideos.length });
      }
      for (const video of favoriteState.videos) {
        if (video.invalid) {
          favoriteState.assignments.set(video.aid, { category: INVALID_CATEGORY, confidence: 1, reason: video.invalidReason || "B站接口标记为已失效" });
        } else if (!favoriteState.assignments.has(video.aid)) {
          favoriteState.assignments.set(video.aid, { category: PENDING_CATEGORY, confidence: 0, reason: "AI 未返回结果" });
        }
      }
      favoriteState.selected.clear();
      favoriteState.classifiedInstruction = el.favoriteInstructionInput.value.trim();
      favoriteState.categoryFilter = "all";
      el.favoriteSchemePanel.classList.add("is-hidden");
      el.favoriteReviewPanel.classList.remove("is-hidden");
      renderCategoryRail();
      renderReview();
      setStep("review");
      updateFavoriteActivity({ state: "complete", title: "视频分类完成", detail: `${favoriteState.assignments.size} 个结果已进入人工复核`, current: Math.max(initialTargets.length, 1), total: Math.max(initialTargets.length, 1) });
      showToast("分类完成，请优先复核待确认项目");
    } catch (error) {
      updateFavoriteActivity({ state: "error", title: "视频分类中断", detail: friendlyError(error) });
      showToast(`分类失败：${friendlyError(error)}`, true);
    } finally {
      setFavoriteBusy(false);
      el.favoriteClassifyBtn.textContent = "使用这套方案并开始分类";
    }
  }

  function categoryCounts() {
    const counts = new Map();
    for (const assignment of favoriteState.assignments.values()) counts.set(assignment.category, (counts.get(assignment.category) || 0) + 1);
    return counts;
  }

  function renderCategoryRail() {
    const counts = categoryCounts();
    const scheme = favoriteState.schemes[favoriteState.schemeIndex];
    el.favoriteCategoryRail.replaceChildren();
    const entries = [{ name: "all", label: "全部视频", count: favoriteState.videos.length }, ...scheme.categories.map((category) => ({ name: category.name, label: category.name, count: counts.get(category.name) || 0 }))];
    for (const entry of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.classList.toggle("is-active", entry.name === favoriteState.categoryFilter);
      button.append(createText("span", "", entry.label), createText("strong", "", String(entry.count)));
      button.addEventListener("click", () => { favoriteState.categoryFilter = entry.name; favoriteState.reviewPage = 0; renderCategoryRail(); renderReview(); });
      el.favoriteCategoryRail.appendChild(button);
    }
  }

  function filteredVideos() {
    const query = el.favoriteSearchInput.value.trim().toLowerCase();
    return favoriteState.videos.filter((video) => {
      const assignment = favoriteState.assignments.get(video.aid);
      const categoryMatch = favoriteState.categoryFilter === "all" || assignment?.category === favoriteState.categoryFilter;
      const queryMatch = !query || `${video.title} ${video.upper?.name || ""}`.toLowerCase().includes(query);
      return categoryMatch && queryMatch;
    });
  }

  function categoryFor(name) {
    return favoriteState.schemes[favoriteState.schemeIndex]?.categories.find((category) => category.name === name) || null;
  }

  function targetFolderIdFor(assignment) {
    if (Object.prototype.hasOwnProperty.call(assignment, "targetFolderId")) return Number(assignment.targetFolderId || 0) || null;
    return Number(categoryFor(assignment.category)?.targetFolderId || 0) || null;
  }

  function populateDestinationSelect(select, assignment) {
    const category = categoryFor(assignment.category);
    select.replaceChildren(new Option(`新建 · ${category?.name || assignment.category}`, "new"));
    for (const folder of favoriteState.folders) select.appendChild(new Option(`现有 · ${folder.title}`, String(folder.id)));
    const targetFolderId = targetFolderIdFor(assignment);
    select.value = targetFolderId ? String(targetFolderId) : "new";
    select.disabled = assignment.category === "待确认";
    select.className = `destination-select ${targetFolderId ? "is-existing" : "is-new"}`;
  }

  function renderReview() {
    const scheme = favoriteState.schemes[favoriteState.schemeIndex];
    const allVideos = filteredVideos();
    const pageSize = 50;
    const pageCount = Math.max(1, Math.ceil(allVideos.length / pageSize));
    favoriteState.reviewPage = Math.min(favoriteState.reviewPage, pageCount - 1);
    const videos = allVideos.slice(favoriteState.reviewPage * pageSize, (favoriteState.reviewPage + 1) * pageSize);
    updateBatchCategoryOptions();
    el.favoriteReviewBody.replaceChildren();
    for (const video of videos) {
      const assignment = favoriteState.assignments.get(video.aid);
      const row = document.createElement("tr");
      row.classList.toggle("is-invalid-video", Boolean(video.invalid));
      const checkCell = document.createElement("td");
      checkCell.className = "checkbox-cell";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.disabled = Boolean(video.invalid);
      check.checked = favoriteState.selected.has(video.aid);
      check.addEventListener("change", () => { check.checked ? favoriteState.selected.add(video.aid) : favoriteState.selected.delete(video.aid); updateReviewSelection(); });
      checkCell.appendChild(check);
      const videoCell = document.createElement("td");
      const videoWrap = document.createElement("div");
      videoWrap.className = "video-cell";
      const cover = video.invalid || !video.cover ? createText("div", "video-cover video-cover-placeholder", video.invalid ? "失效" : "无封面") : document.createElement("img");
      if (cover instanceof HTMLImageElement) {
        cover.className = "video-cover";
        cover.src = video.cover;
        cover.alt = "";
        cover.referrerPolicy = "no-referrer";
      }
      const copy = document.createElement("div");
      const incrementalLabels = { added: "新增", changed: "资料变化", reused: "已整理", invalid: "失效" };
      const meta = video.invalid
        ? `AV${video.aid} · ${video.invalidReason || "B站接口标记为已失效"}`
        : `${video.upper?.name || "未知UP主"} · ${formatVideoDuration(video.duration)}`;
      copy.append(createText("span", "video-title", video.title), createText("span", "video-meta", meta), createText("span", `incremental-badge is-${video.incrementalStatus || "added"}`, incrementalLabels[video.incrementalStatus] || "新增"));
      videoWrap.append(cover, copy);
      videoCell.appendChild(videoWrap);
      const folderCell = createText("td", "", video.originalFolderTitles.join("、"));
      const categoryCell = document.createElement("td");
      const select = document.createElement("select");
      for (const category of scheme.categories) select.appendChild(new Option(category.name, category.name));
      select.value = assignment.category;
      select.disabled = Boolean(video.invalid);
      select.addEventListener("change", () => {
        assignment.category = select.value;
        delete assignment.targetFolderId;
        assignment.confidence = 1;
        assignment.reason = "用户手动调整";
        renderCategoryRail();
        renderReview();
      });
      categoryCell.appendChild(select);
      const destinationCell = document.createElement("td");
      const destinationSelect = document.createElement("select");
      destinationSelect.setAttribute("aria-label", `${video.title}的实际存入收藏夹`);
      populateDestinationSelect(destinationSelect, assignment);
      if (video.invalid) {
        destinationSelect.replaceChildren(new Option("执行前询问是否删除", "invalid"));
        destinationSelect.disabled = true;
        destinationSelect.className = "destination-select is-new";
      }
      destinationSelect.addEventListener("change", () => {
        assignment.targetFolderId = destinationSelect.value === "new" ? null : Number(destinationSelect.value);
        assignment.reason = assignment.targetFolderId ? "用户指定存入现有收藏夹" : "用户指定新建分类收藏夹";
        populateDestinationSelect(destinationSelect, assignment);
      });
      destinationCell.appendChild(destinationSelect);
      const confidence = createText("td", `confidence ${assignment.confidence < 0.8 ? "is-low" : "is-high"}`, `${Math.round(assignment.confidence * 100)}%`);
      const reason = createText("td", "", assignment.reason);
      const actions = document.createElement("td");
      const actionWrap = document.createElement("div");
      actionWrap.className = "favorite-row-actions";
      const accept = createText("button", "", "采用建议");
      accept.type = "button";
      accept.disabled = Boolean(video.invalid);
      accept.addEventListener("click", () => { assignment.confidence = 1; assignment.reason = "已人工确认 AI 建议"; renderReview(); });
      const pending = createText("button", "", "放入待确认");
      pending.type = "button";
      pending.disabled = Boolean(video.invalid);
      pending.addEventListener("click", () => { assignment.category = "待确认"; assignment.confidence = 0; assignment.reason = "用户标记为待确认"; renderCategoryRail(); renderReview(); });
      if (video.invalid) actionWrap.append(createText("span", "", "执行前询问"));
      else actionWrap.append(accept, pending);
      actions.appendChild(actionWrap);
      row.append(checkCell, videoCell, folderCell, categoryCell, destinationCell, confidence, reason, actions);
      el.favoriteReviewBody.appendChild(row);
    }
    const start = allVideos.length ? favoriteState.reviewPage * pageSize + 1 : 0;
    const end = favoriteState.reviewPage * pageSize + videos.length;
    el.favoriteReviewCount.textContent = `显示 ${start}-${end} · 共 ${allVideos.length} 项`;
    el.favoriteReviewPrevBtn.disabled = favoriteState.running || favoriteState.reviewPage === 0;
    el.favoriteReviewNextBtn.disabled = favoriteState.running || favoriteState.reviewPage >= pageCount - 1;
    el.favoriteReviewPageText.textContent = `第 ${favoriteState.reviewPage + 1} / ${pageCount} 页`;
    updateReviewSelection();
  }

  function updateReviewSelection() {
    const invalidAids = new Set(favoriteState.videos.filter((video) => video.invalid).map((video) => video.aid));
    for (const aid of invalidAids) favoriteState.selected.delete(aid);
    const selected = [...favoriteState.selected].filter((aid) => favoriteState.assignments.has(aid));
    const executable = favoriteState.videos.filter((video) => !video.invalid && !["待确认", INVALID_CATEGORY].includes(favoriteState.assignments.get(video.aid)?.category)).map((video) => video.aid);
    el.favoriteSelectionSummary.textContent = `已选择 ${selected.length} 项`;
    setMetric(el.favoriteChangeCount, executable.length, "项");
    const targets = new Set(executable.map((aid) => {
      const assignment = favoriteState.assignments.get(aid);
      return targetFolderIdFor(assignment) ? `id:${targetFolderIdFor(assignment)}` : `new:${assignment.category}`;
    }));
    el.favoriteDestinationCount.textContent = targets.size ? `将写入 ${targets.size} 个目标收藏夹` : "尚未选择变更";
    const hasInvalid = favoriteState.videos.some((video) => video.invalid);
    el.favoritePreviewBtn.disabled = favoriteState.running || (executable.length === 0 && !hasInvalid);
    el.favoritePreviewBtn.textContent = el.favoriteOperationModeSelect.value === "copy" ? "开始复制" : "开始安全移动";
    el.favoriteApplyCategoryBtn.disabled = favoriteState.running || selected.length === 0 || !el.favoriteBatchCategorySelect.value;
  }

  function updateBatchCategoryOptions() {
    const previous = el.favoriteBatchCategorySelect.value;
    const scheme = favoriteState.schemes[favoriteState.schemeIndex];
    el.favoriteBatchCategorySelect.replaceChildren(new Option("选择目标分类", ""));
    for (const category of scheme.categories.filter((item) => item.name !== "待确认")) {
      el.favoriteBatchCategorySelect.appendChild(new Option(category.name, category.name));
    }
    if ([...el.favoriteBatchCategorySelect.options].some((option) => option.value === previous)) {
      el.favoriteBatchCategorySelect.value = previous;
    }
  }

  function applyBatchCategory() {
    const categoryName = el.favoriteBatchCategorySelect.value;
    const category = categoryFor(categoryName);
    if (!category || category.name === "待确认" || !favoriteState.selected.size) return;
    let changed = 0;
    for (const aid of favoriteState.selected) {
      if (favoriteState.videos.find((video) => video.aid === aid)?.invalid) continue;
      const assignment = favoriteState.assignments.get(aid);
      if (!assignment) continue;
      assignment.category = category.name;
      assignment.confidence = 1;
      assignment.reason = "用户批量调整分类";
      delete assignment.targetFolderId;
      changed += 1;
    }
    favoriteState.selected.clear();
    renderCategoryRail();
    renderReview();
    showToast(`已将 ${changed} 个视频调整到“${category.name}”`);
  }

  function selectCurrentResults(mode) {
    for (const video of filteredVideos().filter((item) => !item.invalid)) {
      if (mode === "all") favoriteState.selected.add(video.aid);
      else if (favoriteState.selected.has(video.aid)) favoriteState.selected.delete(video.aid);
      else favoriteState.selected.add(video.aid);
    }
    renderReview();
  }

  function markSelectedPending() {
    for (const aid of favoriteState.selected) {
      if (favoriteState.videos.find((video) => video.aid === aid)?.invalid) continue;
      const assignment = favoriteState.assignments.get(aid);
      if (assignment) Object.assign(assignment, { category: "待确认", confidence: 0, reason: "批量标记为待确认" });
    }
    favoriteState.selected.clear();
    renderCategoryRail();
    renderReview();
  }

  function buildPlan() {
    const folderMap = new Map(favoriteState.folders.map((folder) => [folder.id, folder]));
    const operationMode = el.favoriteOperationModeSelect.value === "copy" ? "copy" : "move";
    favoriteState.invalidCleanup = invalidVideos().map((video) => ({ aid: video.aid, title: video.title, originalFolderIds: [...video.originalFolderIds], status: "waiting", error: "" }));
    favoriteState.plan = favoriteState.videos.filter((video) => !video.invalid).map((video) => {
      const assignment = favoriteState.assignments.get(video.aid) || { category: "待确认", confidence: 0 };
      const targetFolderId = targetFolderIdFor(assignment);
      return {
        aid: video.aid,
        bvid: video.bvid,
        title: video.title,
        cover: video.cover,
        originalFolderIds: [...video.originalFolderIds],
        originalFolderTitles: [...video.originalFolderTitles],
        category: assignment.category,
        confidence: assignment.confidence,
        operationMode,
        targetFolderId,
        destinationTitle: targetFolderId ? folderMap.get(targetFolderId)?.title || assignment.category : assignment.category,
        status: "waiting",
        destinationId: null,
        error: ""
      };
    }).filter((item) => {
      if (item.category === "待确认") return false;
      if (!item.targetFolderId) return true;
      return operationMode === "copy"
        ? !item.originalFolderIds.includes(item.targetFolderId)
        : item.originalFolderIds.some((folderId) => folderId !== item.targetFolderId);
    });
    favoriteState.snapshot = null;
    el.favoriteRollbackBtn.disabled = true;
    el.favoriteRollbackProgress.classList.add("is-hidden");
    setMetric(el.favoriteChangeCount, favoriteState.plan.length, "项");
    const destinations = new Set(favoriteState.plan.map((item) => item.targetFolderId ? `id:${item.targetFolderId}` : `new:${item.category}`));
    el.favoriteDestinationCount.textContent = favoriteState.invalidCleanup.length
      ? `涉及 ${destinations.size} 个目标收藏夹 · ${favoriteState.invalidCleanup.length} 个失效视频待询问删除`
      : `涉及 ${destinations.size} 个目标收藏夹`;
    el.favoriteWaitingCount.textContent = String(favoriteState.plan.length);
    el.favoriteVerifyingCount.textContent = "0";
    el.favoriteVerifiedCount.textContent = "0";
    el.favoriteFailedCount.textContent = "0";
    el.favoriteExecuteBtn.disabled = favoriteState.plan.length === 0 && favoriteState.invalidCleanup.length === 0;
    el.favoriteExecuteBtn.textContent = favoriteState.plan.length ? (operationMode === "copy" ? "开始复制" : "开始安全移动") : favoriteState.invalidCleanup.length ? "处理失效视频" : "没有需要执行的变更";
    el.favoriteExecutionPanel.classList.remove("is-hidden");
    setStep("execute");
    el.favoriteExecutionPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    if (!favoriteState.plan.length && !favoriteState.invalidCleanup.length) saveFavoriteBaseline().catch(() => {});
  }

  function applyVerifiedPlanToBaselineState() {
    const folderMap = new Map(favoriteState.folders.map((folder) => [Number(folder.id), folder.title]));
    for (const item of favoriteState.plan.filter((entry) => entry.status === "verified" && entry.destinationId)) {
      const video = favoriteState.videos.find((entry) => Number(entry.aid) === Number(item.aid));
      const assignment = favoriteState.assignments.get(item.aid) || favoriteState.assignments.get(String(item.aid));
      if (!video || !assignment) continue;
      const ids = item.operationMode === "copy" ? [...new Set([...video.originalFolderIds, item.destinationId])] : [item.destinationId];
      video.originalFolderIds = ids;
      video.originalFolderTitles = ids.map((id) => folderMap.get(Number(id)) || (Number(id) === Number(item.destinationId) ? item.destinationTitle : `收藏夹 ${id}`));
      assignment.targetFolderId = item.destinationId;
      const category = categoryFor(item.category);
      if (category && !category.targetFolderId) category.targetFolderId = item.destinationId;
    }
  }

  function syncVideoMemberships(aid, membershipIds, fallbackFolders = []) {
    const video = favoriteState.videos.find((entry) => Number(entry.aid) === Number(aid));
    if (!video) return;
    const ids = [...new Set((Array.isArray(membershipIds) ? membershipIds : []).map(Number).filter((id) => Number.isFinite(id) && id > 0))];
    const folderMap = new Map([
      ...favoriteState.folders.map((folder) => [Number(folder.id), folder.title]),
      ...(Array.isArray(fallbackFolders) ? fallbackFolders : []).map((folder) => [Number(folder.id), folder.title])
    ]);
    video.originalFolderIds = ids;
    video.originalFolderTitles = ids.map((id) => folderMap.get(id) || `收藏夹 ${id}`);
  }

  function snapshotId() {
    const now = new Date();
    const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
    return `#${date}-${crypto.randomUUID().slice(0, 8)}`;
  }

  function snapshotOperation(item) {
    return {
      aid: item.aid,
      title: item.title,
      originalFolderIds: [...item.originalFolderIds],
      category: item.category,
      operationMode: item.operationMode,
      targetFolderId: item.targetFolderId,
      destinationId: item.destinationId,
      destinationTitle: item.destinationTitle,
      status: item.status,
      error: item.error || ""
    };
  }

  async function createSnapshot() {
    const snapshot = {
      id: snapshotId(),
      createdAt: Date.now(),
      status: "running",
      originalFolders: favoriteState.folders.map((folder) => ({ ...folder })),
      operations: favoriteState.plan.map(snapshotOperation),
      invalidCleanup: BiliIncremental.cloneInvalidCleanup(favoriteState.invalidCleanup),
      operationMode: el.favoriteOperationModeSelect.value === "copy" ? "copy" : "move",
      incremental: favoriteState.diff?.counts || null,
      createdFolderIds: []
    };
    const snapshots = await readStorage(FAVORITE_KEYS.snapshots, []);
    snapshots.unshift(snapshot);
    await writeStorage(FAVORITE_KEYS.snapshots, snapshots.slice(0, 100));
    favoriteState.snapshot = snapshot;
    el.favoriteSnapshotId.textContent = "已建立，可随时回退";
    el.favoriteSnapshotTime.textContent = `创建于 ${formatTime(snapshot.createdAt)}`;
    renderRollbackHistory(snapshots);
    return snapshot;
  }

  async function persistSnapshot(refreshHistory = false) {
    if (!favoriteState.snapshot) return;
    const snapshots = await readStorage(FAVORITE_KEYS.snapshots, []);
    const index = snapshots.findIndex((item) => item.id === favoriteState.snapshot.id && item.createdAt === favoriteState.snapshot.createdAt);
    if (index >= 0) snapshots[index] = favoriteState.snapshot;
    else snapshots.unshift(favoriteState.snapshot);
    const stored = snapshots.slice(0, 100);
    await writeStorage(FAVORITE_KEYS.snapshots, stored);
    if (refreshHistory) renderRollbackHistory(stored);
  }

  function syncInvalidCleanupSnapshot(snapshot = favoriteState.snapshot) {
    if (!snapshot) return;
    snapshot.invalidCleanup = BiliIncremental.cloneInvalidCleanup(favoriteState.invalidCleanup);
  }

  function updateExecutionStats(updateText = true) {
    const counts = { waiting: 0, verifying: 0, verified: 0, failed: 0 };
    for (const item of favoriteState.plan) counts[item.status] = (counts[item.status] || 0) + 1;
    el.favoriteWaitingCount.textContent = String(counts.waiting || 0);
    el.favoriteVerifyingCount.textContent = String(counts.verifying || 0);
    el.favoriteVerifiedCount.textContent = String(counts.verified || 0);
    el.favoriteFailedCount.textContent = String(counts.failed || 0);
    if (updateText) el.favoriteExecutionText.textContent = `已确认 ${counts.verified || 0} / ${favoriteState.plan.length}`;
  }

  function setExecutionPhase(phase) {
    const phases = [el.favoriteExecPrepare, el.favoriteExecCopy, el.favoriteExecVerify, el.favoriteExecCleanup, el.favoriteExecReport];
    const index = Math.max(0, phases.indexOf(phase));
    phases.forEach((item, itemIndex) => {
      item.classList.toggle("is-active", itemIndex === index);
      item.classList.toggle("is-done", itemIndex < index);
    });
  }

  function completeExecutionPhases() {
    for (const item of [el.favoriteExecPrepare, el.favoriteExecCopy, el.favoriteExecVerify, el.favoriteExecCleanup, el.favoriteExecReport]) {
      item.classList.remove("is-active");
      item.classList.add("is-done");
    }
  }

  async function resolveDestinationFolders(snapshot) {
    const folders = await loadFolders();
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    const createdByCategory = new Map();
    for (const item of favoriteState.plan) {
      if (item.destinationId && byId.has(item.destinationId) && !item.targetFolderId) createdByCategory.set(item.category, byId.get(item.destinationId));
    }
    const destinationKeys = [...new Set(favoriteState.plan.map((item) => item.targetFolderId ? `existing:${item.targetFolderId}` : `new:${item.category}`))];
    const prepared = new Set();
    for (const item of favoriteState.plan) {
      const key = item.targetFolderId ? `existing:${item.targetFolderId}` : `new:${item.category}`;
      if (item.targetFolderId) {
        const existing = byId.get(item.targetFolderId);
        if (!existing) throw new Error(`现有收藏夹“${item.destinationTitle}”已不存在，请返回方案页重新选择`);
        item.destinationId = existing.id;
        item.destinationTitle = existing.title;
      } else if (!createdByCategory.has(item.category)) {
        el.favoriteExecutionText.textContent = `正在创建目标收藏夹“${item.category}”…`;
        const created = await sendToBili("createFavoriteFolder", { title: item.category, intro: "由 B站账号管理工具 AI 收藏整理创建" });
        createdByCategory.set(item.category, created);
        byId.set(created.id, created);
        snapshot.createdFolderIds.push(created.id);
        await sleep(1000);
      }
      if (!item.targetFolderId) {
        item.destinationId = createdByCategory.get(item.category).id;
        item.destinationTitle = createdByCategory.get(item.category).title;
      }
      const snapItem = snapshot.operations.find((entry) => entry.aid === item.aid);
      if (snapItem) Object.assign(snapItem, { destinationId: item.destinationId, destinationTitle: item.destinationTitle });
      if (!prepared.has(key)) {
        prepared.add(key);
        el.favoriteExecutionText.textContent = `正在准备目标收藏夹 ${prepared.size}/${destinationKeys.length} · ${item.destinationTitle}`;
      }
      await persistSnapshot();
    }
  }

  async function executePlan() {
    if ((!favoriteState.plan.length && !favoriteState.invalidCleanup.length) || favoriteState.running) return;
    if (await safetyBlocked()) return;
    const operationMode = favoriteState.plan[0]?.operationMode === "copy" ? "copy" : "move";
    const profile = BiliTaskSafety.PROFILES[(await safetySettings()).profile];
    const confirmation = operationMode === "copy"
      ? `执行前检查\n· 待处理：${favoriteState.plan.length} 项\n· 执行节奏：${profile.label}模式\n· 回退记录：本机逐项保存\n\n将复制视频到目标收藏夹，并保留原收藏夹。是否继续？`
      : `执行前检查\n· 待处理：${favoriteState.plan.length} 项\n· 执行节奏：${profile.label}模式\n· 回退记录：本机逐项保存\n\n工具会先复制并确认成功，再移除原位置。是否继续？`;
    if (!confirm(confirmation)) return;
    const pendingInvalid = favoriteState.invalidCleanup.filter((item) => item.status !== "deleted");
    const deleteInvalid = pendingInvalid.length > 0 && confirm(`发现 ${pendingInvalid.length} 个尚未处理的已失效视频。\n\n是否从当前收藏夹中删除这些失效记录？取消则保留，不影响其他整理操作。`);
    if (!favoriteState.plan.length && !deleteInvalid) {
      showToast("已保留失效视频，未执行其他变更");
      return;
    }
    setFavoriteBusy(true, "正在保存回退记录…");
    setExecutionPhase(el.favoriteExecPrepare);
    favoriteState.pauseRequested = false;
    el.favoriteExecuteBtn.disabled = true;
    el.favoritePauseBtn.disabled = false;
    let preparationComplete = false;
    try {
      const resuming = ["paused", "prepareFailed"].includes(favoriteState.snapshot?.status);
      const snapshot = resuming ? favoriteState.snapshot : await createSnapshot();
      if (!resuming || snapshot.status === "prepareFailed") {
        el.favoriteExecutionText.textContent = "正在检查目标收藏夹…";
        await resolveDestinationFolders(snapshot);
      }
      preparationComplete = true;
      snapshot.status = "running";
      await persistSnapshot();
      let index = 0;
      for (const item of favoriteState.plan) {
        if (item.status === "verified") continue;
        if (favoriteState.pauseRequested) break;
        index += 1;
        item.status = "verifying";
        updateExecutionStats();
        el.favoriteExecutionText.textContent = `正在处理 ${index}/${favoriteState.plan.length} · ${item.title}`;
        try {
          if (!item.destinationId) throw new Error("目标收藏夹创建失败");
          const addIds = item.originalFolderIds.includes(item.destinationId) ? [] : [item.destinationId];
          if (addIds.length) {
            setExecutionPhase(el.favoriteExecCopy);
            const copied = await sendToBili("modifyFavoriteResource", { aid: item.aid, addMediaIds: addIds, delMediaIds: [] });
            if (!copied.ok) throw new Error(copied.message || "复制后回查未生效");
          }
          setExecutionPhase(el.favoriteExecVerify);
          const delIds = item.operationMode === "copy" ? [] : item.originalFolderIds.filter((id) => id !== item.destinationId);
          if (delIds.length) {
            setExecutionPhase(el.favoriteExecCleanup);
            const moved = await sendToBili("modifyFavoriteResource", { aid: item.aid, addMediaIds: [], delMediaIds: delIds });
            if (!moved.ok) throw new Error(moved.message || "清理原位置后回查未生效");
          }
          item.status = "verified";
          const snapItem = snapshot.operations.find((entry) => entry.aid === item.aid);
          Object.assign(snapItem, { destinationId: item.destinationId, status: "verified" });
          await addLog("收藏整理", `${item.title} ${item.operationMode === "copy" ? "复制到" : "移动到"} ${item.destinationTitle || item.category}，已回查确认`);
        } catch (error) {
          item.status = "failed";
          item.error = error.message;
          const snapItem = snapshot.operations.find((entry) => entry.aid === item.aid);
          Object.assign(snapItem, { destinationId: item.destinationId, status: "failed", error: error.message });
          await addLog("收藏整理", `${item.title}：${error.message}`, { aid: item.aid }, "error");
          if ([408].includes(Number(error.code)) || /超时|网络/.test(error.message) || BiliTaskSafety.isRiskError(error)) {
            favoriteState.pauseRequested = true;
            if (BiliTaskSafety.isRiskError(error)) await pauseForRisk(error);
            showToast(Number(error.code) === 412 || /412|风控|频率/.test(error.message) ? "操作过于频繁，任务已自动暂停" : "网络响应异常，任务已自动暂停", true);
          }
        }
        await persistSnapshot();
        updateExecutionStats();
        if (!favoriteState.pauseRequested) await waitForSafePace(snapshot.operations.filter((operation) => operation.status === "verified").length);
      }
      if (!favoriteState.pauseRequested && deleteInvalid) {
        setExecutionPhase(el.favoriteExecCleanup);
        let invalidProcessed = favoriteState.invalidCleanup.filter((item) => item.status === "deleted").length;
        for (const item of favoriteState.invalidCleanup) {
          if (item.status === "deleted") continue;
          if (favoriteState.pauseRequested) break;
          el.favoriteExecutionText.textContent = `正在删除失效记录 ${invalidProcessed + 1}/${favoriteState.invalidCleanup.length} · ${item.title}`;
          try {
            const result = await sendToBili("modifyFavoriteResource", { aid: item.aid, addMediaIds: [], delMediaIds: item.originalFolderIds });
            if (!result.ok) throw new Error(result.message || "删除失效记录后回查未生效");
            item.status = "deleted";
            item.error = "";
            invalidProcessed += 1;
            await addLog("收藏整理", `已删除失效视频记录：${item.title}`);
          } catch (error) {
            item.status = "failed";
            item.error = error.message;
            await addLog("收藏整理", `失效视频删除失败：${item.title} · ${error.message}`, { aid: item.aid }, "error");
            if ([408].includes(Number(error.code)) || /超时|网络/.test(error.message) || BiliTaskSafety.isRiskError(error)) {
              favoriteState.pauseRequested = true;
              if (BiliTaskSafety.isRiskError(error)) await pauseForRisk(error);
              showToast(BiliTaskSafety.isRiskError(error) ? "删除失效视频时触发风控，任务已自动暂停" : "删除失效视频时网络异常，任务已自动暂停", true);
            }
          }
          syncInvalidCleanupSnapshot(snapshot);
          await persistSnapshot();
          if (!favoriteState.pauseRequested) await waitForSafePace(invalidProcessed);
        }
        favoriteState.videos = favoriteState.videos.filter((video) => !video.invalid || !favoriteState.invalidCleanup.some((item) => item.aid === video.aid && item.status === "deleted"));
        for (const item of favoriteState.invalidCleanup.filter((entry) => entry.status === "deleted")) favoriteState.assignments.delete(item.aid);
      }
      const verifiedTotal = snapshot.operations.filter((item) => item.status === "verified").length;
      const failedTotal = snapshot.operations.filter((item) => item.status === "failed").length
        + favoriteState.invalidCleanup.filter((item) => item.status === "failed").length;
      const needsRetry = favoriteState.pauseRequested || failedTotal > 0;
      snapshot.status = needsRetry ? "paused" : "complete";
      syncInvalidCleanupSnapshot(snapshot);
      await persistSnapshot(true);
      if (!favoriteState.pauseRequested && !failedTotal) {
        applyVerifiedPlanToBaselineState();
        await saveFavoriteBaseline();
      }
      if (needsRetry) {
        setExecutionPhase(el.favoriteExecCopy);
        el.favoriteExecutionText.textContent = favoriteState.pauseRequested
          ? `任务已暂停 · 已确认 ${verifiedTotal} 项`
          : `整理完成但有 ${failedTotal} 项失败，可重试失败项目`;
      } else {
        completeExecutionPhases();
        el.favoriteExecutionText.textContent = `整理完成 · ${verifiedTotal} 项均已确认生效`;
      }
      el.favoriteRollbackBtn.disabled = !snapshot.operations.some((item) => item.status === "verified");
      el.favoriteExecuteBtn.disabled = !needsRetry;
      el.favoriteExecuteBtn.textContent = favoriteState.pauseRequested ? "继续执行剩余项目" : failedTotal ? "重试失败项目" : "执行完成";
      showToast(favoriteState.pauseRequested ? "任务已暂停，可稍后继续" : failedTotal ? `整理完成，${failedTotal} 项可重试` : "收藏整理完成，所有项目均已确认生效", failedTotal > 0);
    } catch (error) {
      if (favoriteState.snapshot) {
        favoriteState.snapshot.status = preparationComplete ? "paused" : "prepareFailed";
        await persistSnapshot(true).catch(() => {});
      }
      favoriteState.pauseRequested = true;
      el.favoriteExecuteBtn.disabled = false;
      el.favoriteExecuteBtn.textContent = preparationComplete ? "继续执行剩余项目" : "重试准备并执行";
      el.favoriteExecutionText.textContent = preparationComplete ? "任务已暂停，可继续执行剩余项目" : `准备失败：${friendlyError(error)}`;
      showToast(`执行失败：${friendlyError(error)}`, true);
    } finally {
      setFavoriteBusy(false);
      el.favoritePauseBtn.disabled = true;
      updateExecutionStats(false);
    }
  }

  async function rollbackPlan(selectedSnapshot = favoriteState.snapshot) {
    if (favoriteState.running) return;
    if (await safetyBlocked()) return;
    const snapshot = selectedSnapshot;
    if (!snapshot) return;
    const verified = snapshot.operations.filter((item) => item.status === "verified" && item.destinationId);
    if (!verified.length) return;
    const copyOnly = verified.every((item) => item.operationMode === "copy");
    const confirmation = copyOnly
      ? `将移除这次复制到目标收藏夹的 ${verified.length} 个视频，原收藏夹不会改变。是否继续？`
      : `将回退 ${verified.length} 项已验证变更，恢复执行前的收藏夹归属。是否继续？`;
    if (!confirm(confirmation)) return;
    favoriteState.snapshot = snapshot;
    favoriteState.plan = snapshot.operations.map((item) => ({ ...item, originalFolderIds: [...item.originalFolderIds] }));
    el.favoriteExecutionPanel.classList.remove("is-hidden");
    setStep("execute");
    updateExecutionStats(false);
    const updateRollbackProgress = ({ status, current, processed, total, success, failed, progressState = "running" }) => {
      const percent = total ? Math.round((processed / total) * 100) : 0;
      el.favoriteRollbackProgress.classList.remove("is-hidden");
      el.favoriteRollbackProgress.dataset.state = progressState;
      el.favoriteRollbackStatus.textContent = status;
      el.favoriteRollbackPercent.textContent = `${percent}%`;
      el.favoriteRollbackFill.style.width = `${percent}%`;
      el.favoriteRollbackFill.parentElement.setAttribute("aria-valuenow", String(percent));
      el.favoriteRollbackCurrent.textContent = current;
      el.favoriteRollbackStats.textContent = `已处理 ${processed}/${total} · 成功 ${success} · 失败 ${failed}`;
    };
    let restored = 0;
    let failed = 0;
    let currentTitle = "正在读取回退记录";
    snapshot.status = "rollingBack";
    updateRollbackProgress({ status: "正在回退收藏整理", current: currentTitle, processed: 0, total: verified.length, success: 0, failed: 0 });
    setFavoriteBusy(true, "正在回退本次整理…");
    try {
      for (const item of verified) {
        currentTitle = item.title || `视频 AV${item.aid}`;
        el.favoriteExecutionText.textContent = `正在回退：${currentTitle}`;
        updateRollbackProgress({ status: "正在逐项恢复收藏夹归属", current: `当前：${currentTitle}`, processed: restored, total: verified.length, success: restored, failed });
        const addedOnly = item.originalFolderIds.includes(item.destinationId) ? [] : [item.destinationId];
        const addBack = item.operationMode === "copy" ? [] : item.originalFolderIds;
        let restoredMemberships = [...item.originalFolderIds];
        if (addBack.length || addedOnly.length) {
          const result = await sendToBili("modifyFavoriteResource", { aid: item.aid, addMediaIds: addBack, delMediaIds: addedOnly });
          if (!result.ok) throw new Error(`${item.title} 回退后回查未生效`);
          if (Array.isArray(result.memberships)) restoredMemberships = result.memberships;
        }
        syncVideoMemberships(item.aid, restoredMemberships, snapshot.originalFolders);
        item.status = "rolledBack";
        const planItem = favoriteState.plan.find((entry) => entry.aid === item.aid);
        if (planItem) planItem.status = "rolledBack";
        restored += 1;
        await persistSnapshot();
        updateExecutionStats();
        updateRollbackProgress({ status: "正在逐项恢复收藏夹归属", current: `已确认：${currentTitle}`, processed: restored, total: verified.length, success: restored, failed });
        await waitForSafePace(restored);
      }
      snapshot.status = "rolledBack";
      await persistSnapshot(true);
      await invalidateFavoriteBaseline();
      el.favoriteRollbackBtn.disabled = true;
      el.favoriteExecutionText.textContent = `回退完成：已恢复 ${restored} 个视频的原收藏夹归属`;
      updateRollbackProgress({ status: "回退完成", current: "所有项目均已回查确认", processed: verified.length, total: verified.length, success: restored, failed: 0, progressState: "complete" });
      await addLog("收藏回退", `已恢复 ${restored} 个视频的原收藏夹归属`);
      showToast(`已回退 ${restored} 项，并逐项确认恢复成功`);
    } catch (error) {
      failed = 1;
      snapshot.status = "rollbackFailed";
      snapshot.rollbackError = friendlyError(error);
      await persistSnapshot(true).catch(() => {});
      if (restored > 0) await invalidateFavoriteBaseline().catch(() => {});
      if (BiliTaskSafety.isRiskError(error)) await pauseForRisk(error);
      el.favoriteExecutionText.textContent = `回退暂停：${friendlyError(error)}`;
      updateRollbackProgress({ status: "回退已暂停", current: `停在：${currentTitle}`, processed: restored + failed, total: verified.length, success: restored, failed, progressState: "paused" });
      showToast(`回退暂停：${friendlyError(error)}`, true);
    } finally {
      setFavoriteBusy(false);
    }
  }

  function exportPlan() {
    downloadJson(`bili-favorite-plan-${Date.now()}.json`, {
      exportedAt: new Date().toISOString(),
      instruction: el.favoriteInstructionInput.value,
      scheme: favoriteState.schemes[favoriteState.schemeIndex],
      plan: favoriteState.plan,
      snapshot: favoriteState.snapshot
    });
  }

  async function openSettings() {
    const settings = await readAiSettings();
    el.favoriteProviderSelect.value = settings.provider;
    el.favoriteModelInput.value = settings.model;
    el.favoriteCustomUrlInput.value = settings.customBaseUrl;
    el.favoriteApiKeyInput.value = settings.apiKey;
    el.favoriteRememberKeyInput.checked = settings.remember;
    updateProviderFields();
    window.dispatchEvent(new CustomEvent("settings:open"));
  }

  async function restoreLatestSnapshot() {
    const snapshots = await readStorage(FAVORITE_KEYS.snapshots, []);
    renderRollbackHistory(snapshots);
    const latest = snapshots.find((item) => {
      if (!["running", "paused", "prepareFailed", "complete"].includes(item.status)) return false;
      return item.status !== "complete" || item.operations?.some((operation) => operation.status === "verified");
    });
    if (!latest) return;
    favoriteState.snapshot = latest;
    favoriteState.plan = latest.operations.map((item) => ({ ...item }));
    favoriteState.invalidCleanup = BiliIncremental.recoverInvalidCleanup(latest);
    el.favoriteSnapshotId.textContent = "已建立，可随时回退";
    el.favoriteSnapshotTime.textContent = `创建于 ${formatTime(latest.createdAt)}`;
    el.favoriteRollbackBtn.disabled = !latest.operations.some((operation) => operation.status === "verified");
    if (["running", "paused", "prepareFailed"].includes(latest.status)) {
      el.favoriteExecutionPanel.classList.remove("is-hidden");
      el.favoriteSetup.classList.add("is-hidden");
      el.favoriteSchemePanel.classList.add("is-hidden");
      el.favoriteReviewPanel.classList.add("is-hidden");
      el.favoriteExecuteBtn.disabled = false;
      el.favoriteExecuteBtn.textContent = latest.status === "prepareFailed" ? "重试准备并执行" : "继续执行剩余项目";
      el.favoriteExecutionText.textContent = `已恢复未完成任务 · 已确认 ${latest.operations.filter((item) => item.status === "verified").length}/${latest.operations.length}`;
      setExecutionPhase(el.favoriteExecCopy);
      setStep("execute");
      updateExecutionStats(false);
    }
  }

  async function deleteRollbackRecord(snapshot) {
    if (favoriteState.running || !snapshot?.id) return;
    const available = snapshot.operations?.filter((operation) => operation.status === "verified").length || 0;
    const warning = available
      ? `删除后将无法再通过工具回退这次整理中的 ${available} 项变更。B站现有收藏内容不会改变。确认删除？`
      : "这条记录已经没有可回退项目。确认从本机删除？";
    if (!confirm(warning)) return;
    const snapshots = await readStorage(FAVORITE_KEYS.snapshots, []);
    const remaining = snapshots.filter((item) => item.id !== snapshot.id || item.createdAt !== snapshot.createdAt);
    await writeStorage(FAVORITE_KEYS.snapshots, remaining);
    if (favoriteState.snapshot?.id === snapshot.id && favoriteState.snapshot?.createdAt === snapshot.createdAt) {
      favoriteState.snapshot = null;
      el.favoriteSnapshotId.textContent = "回退记录已删除";
      el.favoriteSnapshotTime.textContent = "本次整理无法再通过工具回退";
      el.favoriteRollbackBtn.disabled = true;
    }
    renderRollbackHistory(remaining);
    await addLog("收藏记录", `已删除 ${formatTime(snapshot.createdAt)} 的本地回退记录`);
    showToast("回退记录已从本机删除");
  }

  function renderRollbackHistory(snapshots) {
    const records = (Array.isArray(snapshots) ? snapshots : [])
      .filter((snapshot) => snapshot.operations?.some((operation) => ["verified", "rolledBack"].includes(operation.status)));
    el.favoriteHistoryPanel.classList.toggle("is-hidden", records.length === 0);
    el.favoriteHistoryList.replaceChildren();
    if (!records.length) return;
    const pageSize = 8;
    const pageCount = Math.ceil(records.length / pageSize);
    favoriteState.historyPage = Math.min(favoriteState.historyPage, pageCount - 1);
    const pageRecords = records.slice(favoriteState.historyPage * pageSize, (favoriteState.historyPage + 1) * pageSize);
    const statusNames = { complete: "整理完成", paused: "已暂停", rollingBack: "回退中", rollbackFailed: "回退未完成", rolledBack: "已回退", running: "执行中" };
    for (const snapshot of pageRecords) {
      const available = snapshot.operations.filter((operation) => operation.status === "verified");
      const rolledBack = snapshot.operations.filter((operation) => operation.status === "rolledBack").length;
      const targets = [...new Set(snapshot.operations.map((operation) => operation.destinationTitle).filter(Boolean))];
      const copyOnly = snapshot.operations.every((operation) => operation.operationMode === "copy");
      const row = document.createElement("div");
      row.className = "favorite-history-row";
      const time = document.createElement("div");
      time.className = "favorite-history-copy";
      time.append(createText("strong", "", formatTime(snapshot.createdAt)), createText("small", "", statusNames[snapshot.status] || "未完成"));
      const target = document.createElement("div");
      target.className = "favorite-history-copy";
      target.append(createText("strong", "", targets.slice(0, 3).join("、") || "收藏整理"), createText("small", "", `${copyOnly ? "仅复制" : "安全移动"} · ${targets.length > 3 ? `共 ${targets.length} 个目标收藏夹` : `${targets.length} 个目标收藏夹`}`));
      if (snapshot.incremental) target.querySelector("small").textContent += ` · 新增 ${snapshot.incremental.added || 0} / 变化 ${snapshot.incremental.changed || 0}`;
      const count = document.createElement("div");
      count.className = "favorite-history-copy";
      count.append(createText("strong", "", `${available.length} 项可回退`), createText("small", "", rolledBack ? `已回退 ${rolledBack} 项` : "尚未回退"));
      const actions = document.createElement("div");
      actions.className = "favorite-history-actions";
      const rollbackButton = createText("button", "button button-danger-soft", available.length ? "回退这次整理" : "已全部回退");
      rollbackButton.type = "button";
      rollbackButton.disabled = available.length === 0 || favoriteState.running;
      rollbackButton.addEventListener("click", () => rollbackPlan(snapshot));
      const deleteButton = createText("button", "button button-ghost", "删除记录");
      deleteButton.type = "button";
      deleteButton.disabled = favoriteState.running;
      deleteButton.addEventListener("click", () => deleteRollbackRecord(snapshot));
      actions.append(rollbackButton, deleteButton);
      row.append(time, target, count, actions);
      el.favoriteHistoryList.appendChild(row);
    }
    const pager = document.createElement("div");
    pager.className = "history-pager";
    const previous = createText("button", "button button-ghost", "上一页");
    const next = createText("button", "button button-ghost", "下一页");
    previous.disabled = favoriteState.historyPage === 0;
    next.disabled = favoriteState.historyPage >= pageCount - 1;
    previous.addEventListener("click", () => { favoriteState.historyPage -= 1; renderRollbackHistory(records); });
    next.addEventListener("click", () => { favoriteState.historyPage += 1; renderRollbackHistory(records); });
    pager.append(previous, createText("span", "", `第 ${favoriteState.historyPage + 1} / ${pageCount} 页 · 共 ${records.length} 条`), next);
    el.favoriteHistoryList.appendChild(pager);
  }

  function bindFavoriteEvents() {
    el.favoriteProviderSelect.addEventListener("change", () => {
      el.favoriteModelInput.value = DEFAULT_MODELS[el.favoriteProviderSelect.value] ?? "";
      updateProviderFields();
    });
    el.favoriteSaveSettingsBtn.addEventListener("click", async (event) => { event.preventDefault(); await saveAiSettings(); });
    el.favoriteScanBtn.addEventListener("click", () => scanFavorites());
    el.favoriteScanPauseBtn.addEventListener("click", () => {
      if (!favoriteState.running) return;
      favoriteState.scanPauseRequested = true;
      el.favoriteScanPauseBtn.disabled = true;
      el.favoriteScanPauseBtn.textContent = "正在暂停…";
      if (favoriteState.scanTask) {
        favoriteState.scanTask.current = "将在当前请求完成后暂停";
        renderFavoriteScanProgress();
      }
    });
    el.favoriteScanRestartBtn.addEventListener("click", () => {
      if (favoriteState.running) return;
      if (!confirm("重新开始会丢弃当前收藏扫描游标，并按现有范围从第一页读取。是否继续？")) return;
      scanFavorites({ restart: true });
    });
    el.favoriteGenerateBtn.addEventListener("click", generateSchemes);
    el.favoriteBackPromptBtn.addEventListener("click", () => {
      el.favoriteSchemePanel.classList.add("is-hidden");
      el.favoriteSetup.classList.remove("is-hidden");
      setStep("scheme");
    });
    el.favoriteRegenerateBtn.addEventListener("click", generateSchemes);
    el.favoriteClassifyBtn.addEventListener("click", classifyVideos);
    el.favoriteReviewBackBtn.addEventListener("click", () => {
      el.favoriteReviewPanel.classList.add("is-hidden");
      el.favoriteExecutionPanel.classList.add("is-hidden");
      el.favoriteSchemePanel.classList.add("is-hidden");
      el.favoriteSetup.classList.remove("is-hidden");
      setStep("scheme");
    });
    el.favoriteSearchInput.addEventListener("input", () => { favoriteState.reviewPage = 0; renderReview(); });
    el.favoriteReviewPrevBtn.addEventListener("click", () => { favoriteState.reviewPage -= 1; renderReview(); });
    el.favoriteReviewNextBtn.addEventListener("click", () => { favoriteState.reviewPage += 1; renderReview(); });
    el.favoriteSelectAllBtn.addEventListener("click", () => selectCurrentResults("all"));
    el.favoriteInvertSelectionBtn.addEventListener("click", () => selectCurrentResults("invert"));
    el.favoriteBatchCategorySelect.addEventListener("change", updateReviewSelection);
    el.favoriteApplyCategoryBtn.addEventListener("click", applyBatchCategory);
    el.favoriteMarkPendingBtn.addEventListener("click", markSelectedPending);
    el.favoritePreviewBtn.addEventListener("click", async () => { buildPlan(); await executePlan(); });
    el.favoriteOperationModeSelect.addEventListener("change", () => {
      const copyOnly = el.favoriteOperationModeSelect.value === "copy";
      el.favoriteSafetyDescription.textContent = copyOnly ? "复制到目标收藏夹，原收藏夹中的视频保持不变。" : "先复制并确认生效，再从原收藏夹移除。";
      el.favoriteExecCleanup.textContent = copyOnly ? "保留原位置" : "清理原位置";
      el.favoritePreviewBtn.textContent = copyOnly ? "开始复制" : "开始安全移动";
      if (favoriteState.assignments.size && !el.favoriteExecutionPanel.classList.contains("is-hidden")) buildPlan();
    });
    el.favoriteInstructionInput.addEventListener("input", () => setStep("scheme"));
    el.favoriteChangedPolicySelect.addEventListener("change", () => {
      if (!favoriteState.videos.length) return;
      for (const video of favoriteState.videos) {
        if (video.incrementalStatus === "changed") favoriteState.assignments.delete(video.aid);
      }
      applyIncrementalDiff();
      const hasReusableScheme = incrementalEnabled() && Boolean(favoriteState.baseline?.scheme);
      el.favoriteGenerateBtn.disabled = !hasReusableScheme && analysisVideos().length === 0;
      el.favoriteGenerateBtn.textContent = hasReusableScheme ? (analysisVideos().length ? "复用上次方案并分析增量" : "查看上次分类方案") : "生成分类方案";
    });
    el.favoriteIncrementalModeSelect.addEventListener("change", () => {
      if (favoriteState.videos.length) showToast("整理方式已变化，请重新扫描以准确计算基线差异");
    });
    for (const step of steps) {
      const activate = () => navigateToStep(step.dataset.favoriteStep);
      step.addEventListener("click", activate);
      step.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        activate();
      });
    }
    el.favoriteExecuteBtn.addEventListener("click", executePlan);
    el.favoritePauseBtn.addEventListener("click", () => { favoriteState.pauseRequested = true; el.favoritePauseBtn.disabled = true; });
    el.favoriteRollbackBtn.addEventListener("click", () => rollbackPlan());
    el.favoriteExportPlanBtn.addEventListener("click", exportPlan);
    window.addEventListener("settings:shown", openSettings);
    window.addEventListener("favorites:shown", async () => {
      if (!favoriteState.folders.length) {
        try { await loadFolders(); } catch (_error) { return; }
      }
      const task = favoriteState.scanTask;
      if (task && ["paused", "failed"].includes(task.status) && [...el.favoriteSourceSelect.options].some((option) => option.value === String(task.selectedId))) {
        el.favoriteSourceSelect.value = String(task.selectedId);
      }
      renderFavoriteScanProgress(task);
      if (favoriteState.running) {
        el.favoriteScanPauseBtn.disabled = false;
        setStep("scan");
      }
    });
  }

  bindFavoriteEvents();
  restoreFavoriteScanTask().catch(() => {});
  restoreLatestSnapshot().catch(() => {});
})();
