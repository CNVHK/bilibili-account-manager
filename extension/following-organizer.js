(() => {
  const STORAGE_KEYS = {
    ai: "favorites.ai.v1",
    snapshots: "followingOrganizer.snapshots.v1"
  };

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
    await writeStorage("taskSafety.cooldown.v1", BiliTaskSafety.createCooldown(await safetySettings(), error?.message));
    window.dispatchEvent(new CustomEvent("safety:changed"));
  }

  async function waitForSafePace(completedCount) {
    await BiliTaskSafety.sleep(BiliTaskSafety.nextDelay(await safetySettings(), completedCount).delay);
  }

  const state = {
    groups: [],
    accounts: [],
    schemes: [],
    schemeIndex: 0,
    assignments: new Map(),
    selected: new Set(),
    categoryFilter: "all",
    plan: [],
    snapshot: null,
    classifiedInstruction: null,
    running: false,
    pauseRequested: false,
    initialized: false,
    historyPage: 0,
    reviewPage: 0
  };

  const ids = [
    "followingOrganizerPanel", "followAccountCount", "followGroupCount",
    "followActivity", "followActivityTitle", "followActivityDetail", "followActivityCount", "followActivityFill",
    "followChangeCount", "followTargetCount", "followOperationModeSelect", "followOperationDescription",
    "followSnapshotId", "followSnapshotTime", "followSetup", "followSourceSelect", "followScanLimitSelect",
    "followScanBtn", "followInstructionInput", "followGenerateBtn", "followSchemePanel", "followSchemes",
    "followCategoryEditor", "followBackPromptBtn", "followRegenerateBtn", "followClassifyBtn",
    "followReviewPanel", "followCategoryRail", "followSelectionSummary", "followSelectAllBtn",
    "followInvertSelectionBtn", "followBatchCategorySelect", "followApplyCategoryBtn", "followReviewBackBtn", "followSearchInput", "followReviewBody",
    "followReviewCount", "followReviewPrevBtn", "followReviewNextBtn", "followReviewPageText", "followPreviewBtn", "followExecutionPanel", "followExecutionText",
    "followExportPlanBtn", "followExecuteBtn", "followPauseBtn", "followRollbackBtn",
    "followRollbackProgress", "followRollbackStatus", "followRollbackPercent", "followRollbackFill", "followRollbackCurrent", "followRollbackStats",
    "followExecPrepare", "followExecCreate", "followExecWrite", "followExecVerify", "followExecReport",
    "followWaitingCount", "followVerifyingCount", "followVerifiedCount", "followFailedCount",
    "followHistoryPanel", "followHistoryList"
  ];
  const el = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  const steps = [...document.querySelectorAll("[data-follow-step]")];

  function stepAvailable(name) {
    if (name === "scan") return true;
    if (name === "scheme") return state.accounts.length > 0;
    if (name === "review") {
      return state.assignments.size > 0
        && state.classifiedInstruction === el.followInstructionInput.value.trim();
    }
    if (name === "execute") return state.plan.length > 0;
    return false;
  }

  function setStep(name) {
    const order = ["scan", "scheme", "review", "execute"];
    const activeIndex = order.indexOf(name);
    steps.forEach((item, index) => {
      item.classList.toggle("is-active", index === activeIndex);
      item.classList.toggle("is-done", index < activeIndex);
      const available = stepAvailable(item.dataset.followStep);
      item.classList.toggle("is-available", available);
      item.tabIndex = available && !state.running ? 0 : -1;
      item.setAttribute("aria-disabled", String(!available || state.running));
      const status = item.querySelector("small");
      if (status) status.textContent = index === activeIndex ? "进行中" : available ? "可跳转" : "等待上一步";
    });
  }

  function navigateToStep(name) {
    if (state.running || !stepAvailable(name)) return;
    el.followSetup.classList.add("is-hidden");
    el.followSchemePanel.classList.add("is-hidden");
    el.followReviewPanel.classList.add("is-hidden");
    el.followExecutionPanel.classList.add("is-hidden");
    if (name === "scan") el.followSetup.classList.remove("is-hidden");
    if (name === "scheme") {
      if (state.schemes.length) el.followSchemePanel.classList.remove("is-hidden");
      else el.followSetup.classList.remove("is-hidden");
    }
    if (name === "review") {
      renderReview();
      el.followReviewPanel.classList.remove("is-hidden");
    }
    if (name === "execute") el.followExecutionPanel.classList.remove("is-hidden");
    setStep(name);
  }

  function setBusy(busy, label = "") {
    state.running = busy;
    for (const control of [el.followScanBtn, el.followGenerateBtn, el.followClassifyBtn, el.followPreviewBtn, el.followBackPromptBtn, el.followReviewBackBtn, el.followRegenerateBtn, el.followOperationModeSelect, el.followBatchCategorySelect, el.followApplyCategoryBtn]) {
      control.disabled = busy;
    }
    el.followGenerateBtn.disabled = busy || state.accounts.length === 0;
    el.followPreviewBtn.disabled = busy || state.selected.size === 0;
    el.followApplyCategoryBtn.disabled = busy || state.selected.size === 0 || !el.followBatchCategorySelect.value;
    if (label) el.followExecutionText.textContent = label;
    const activeStep = steps.find((item) => item.classList.contains("is-active"))?.dataset.followStep;
    if (activeStep) setStep(activeStep);
  }

  function updateFollowActivity({ state = "running", title, detail = "", current, total } = {}) {
    const determinate = Number.isFinite(current) && Number.isFinite(total) && total > 0;
    const percent = determinate ? Math.max(0, Math.min(100, Math.round((current / total) * 100))) : state === "complete" ? 100 : 0;
    el.followActivity.classList.remove("is-hidden");
    el.followActivity.dataset.state = state;
    el.followActivity.dataset.indeterminate = String(state === "running" && !determinate);
    el.followActivityTitle.textContent = title || "正在处理";
    el.followActivityDetail.textContent = detail || "请保持当前页面打开";
    el.followActivityCount.textContent = determinate ? `${current}/${total} · ${percent}%` : state === "complete" ? "完成" : state === "error" ? "已中断" : "处理中";
    el.followActivityFill.style.width = `${percent}%`;
    el.followActivity.querySelector("[role='progressbar']")?.setAttribute("aria-valuenow", String(percent));
  }

  function setMetric(target, value, unit) {
    target.replaceChildren(document.createTextNode(`${formatNumber(value)} `), createText("small", "", unit));
  }

  function groupName(id) {
    return state.groups.find((group) => group.id === Number(id))?.name || (Number(id) === 0 ? "默认分组" : Number(id) === -10 ? "特别关注" : `分组 ${id}`);
  }

  function accountGroupIds(account) {
    const ids = Array.isArray(account.tag) ? account.tag.map(Number).filter(Number.isInteger) : [];
    const normalized = [...new Set(ids)];
    if (!normalized.some((id) => id > 0)) normalized.push(0);
    return normalized;
  }

  function updateSourceOptions() {
    const selected = el.followSourceSelect.value;
    el.followSourceSelect.replaceChildren(new Option("全部关注", "all"));
    for (const group of state.groups.filter((item) => item.id >= 0)) {
      el.followSourceSelect.appendChild(new Option(`${group.name}（${group.count}）`, String(group.id)));
    }
    if ([...el.followSourceSelect.options].some((option) => option.value === selected)) el.followSourceSelect.value = selected;
  }

  async function loadGroups() {
    state.groups = await sendToBili("getFollowTags");
    updateSourceOptions();
    el.followGroupCount.textContent = `共 ${state.groups.filter((item) => item.id >= 0).length} 个普通分组`;
    return state.groups;
  }

  async function scanFollowing() {
    setBusy(true);
    setStep("scan");
    updateFollowActivity({ title: "正在扫描关注", detail: "读取现有分组和关注账号列表" });
    const originalLabel = el.followScanBtn.textContent;
    state.accounts = [];
    state.assignments.clear();
    state.selected.clear();
    state.schemes = [];
    state.plan = [];
    state.classifiedInstruction = null;
    try {
      await loadGroups();
      const source = el.followSourceSelect.value;
      const limitValue = el.followScanLimitSelect.value;
      const limit = limitValue === "all" ? Number.POSITIVE_INFINITY : Number(limitValue);
      let page = 1;
      let total = 0;
      while (state.accounts.length < limit) {
        const sourceName = source === "all" ? "全部关注" : groupName(source);
        el.followScanBtn.textContent = `正在扫描${sourceName} · 第 ${page} 页`;
        const data = source === "all"
          ? await sendToBili("getRelationsPage", { kind: "following", page, pageSize: 50 })
          : await sendToBili("getFollowTagPage", { tagId: Number(source), page, pageSize: 50 });
        total = data.total;
        if (!data.list.length) break;
        state.accounts.push(...data.list.slice(0, Math.max(0, limit - state.accounts.length)));
        setMetric(el.followAccountCount, state.accounts.length, "个账号");
        updateFollowActivity({ title: "正在扫描关注", detail: `第 ${page} 页 · 已读取 ${state.accounts.length} 个账号`, current: state.accounts.length, total: Number.isFinite(total) && total > 0 ? Math.min(limit, total) : undefined });
        if (data.list.length < 50 || (Number.isFinite(total) && total > 0 && page * 50 >= total)) break;
        page += 1;
        await sleep(220);
      }
      if (!state.accounts.length) throw new Error("当前范围没有可整理的关注账号");
      el.followGroupCount.textContent = source === "all" ? `账号共有 ${state.groups.length} 个分组` : `来源：${groupName(source)}`;
      el.followGenerateBtn.disabled = false;
      setStep("scheme");
      updateFollowActivity({ state: "complete", title: "关注扫描完成", detail: `已读取 ${state.accounts.length} 个账号，可开始生成分组方案`, current: state.accounts.length, total: state.accounts.length });
      showToast(`已扫描 ${state.accounts.length} 个关注账号`);
    } catch (error) {
      updateFollowActivity({ state: "error", title: "关注扫描中断", detail: error.message || "请检查连接后重试" });
      showToast(error.message || "关注扫描失败", true);
    } finally {
      el.followScanBtn.textContent = originalLabel;
      setBusy(false);
    }
  }

  async function readAiSettings() {
    const saved = await readStorage(STORAGE_KEYS.ai, {});
    return {
      provider: saved.provider || "openai",
      model: saved.model || "gpt-4.1-mini",
      apiKey: sessionStorage.getItem("favorites.ai.key") || saved.apiKey || ""
    };
  }

  async function callAi(messages) {
    const settings = await readAiSettings();
    if (!settings.apiKey) {
      window.dispatchEvent(new CustomEvent("settings:open"));
      throw new Error("请先配置 AI 服务");
    }
    return sendToBili("requestAi", { provider: settings.provider, model: settings.model, apiKey: settings.apiKey, messages });
  }

  function compactAccount(account) {
    return {
      mid: account.mid,
      name: account.name,
      sign: String(account.sign || "").slice(0, 100),
      official: account.officialDesc || "",
      currentGroups: accountGroupIds(account).map(groupName)
    };
  }

  async function prepareLicenseAccess() {
    const ids = state.accounts.map((account) => String(account.mid));
    const access = await BiliLicense.authorize("following", ids);
    if (!access.allowed) {
      BiliLicense.showUpgrade("following", access.reason);
      return null;
    }
    if (access.mode === "trial" && state.accounts.length > access.limit) {
      const allowed = new Set(access.itemIds.map(String));
      state.accounts = state.accounts.filter((account) => allowed.has(String(account.mid))).slice(0, access.limit);
      setMetric(el.followAccountCount, state.accounts.length, "个账号");
      showToast(`内测试用将整理当前范围的前 ${access.limit} 项`);
    }
    return access;
  }

  function matchExistingGroup(category) {
    const groups = state.groups.filter((group) => Number(group.id) >= 0);
    const confidence = Number(category?.matchConfidence);
    const rawGroupId = category?.existingGroupId ?? category?.targetGroupId;
    const rawId = rawGroupId === null || rawGroupId === undefined || rawGroupId === "" ? Number.NaN : Number(rawGroupId);
    const byId = groups.find((group) => Number(group.id) === rawId);
    if (byId && (!Number.isFinite(confidence) || confidence >= 0.75)) {
      return { group: byId, confidence: Number.isFinite(confidence) ? confidence : 1, reason: String(category?.matchReason || "AI 返回了有效分组 ID") };
    }
    const name = String(category?.existingGroupName || category?.name || "").trim();
    const byName = groups.find((group) => String(group.name || "").trim() === name);
    if (byName && (!Number.isFinite(confidence) || confidence >= 0.75)) {
      return { group: byName, confidence: Number.isFinite(confidence) ? confidence : 0.9, reason: String(category?.matchReason || "名称精确匹配现有分组") };
    }
    return null;
  }

  function normalizeSchemes(payload) {
    const raw = Array.isArray(payload?.schemes) ? payload.schemes : [];
    const schemes = raw.slice(0, 3).map((scheme, schemeIndex) => ({
      name: String(scheme?.name || `方案 ${schemeIndex + 1}`).trim().slice(0, 20),
      description: String(scheme?.description || "").trim().slice(0, 120),
      categories: (Array.isArray(scheme?.categories) ? scheme.categories : []).slice(0, 24).map((category, index) => {
        const name = String(category?.name || `分组 ${index + 1}`).trim().slice(0, 16);
        const match = name === "待确认" ? null : matchExistingGroup(category);
        return {
          name,
          description: String(category?.description || "").trim().slice(0, 100),
          targetGroupId: match ? Number(match.group.id) : null,
          matchConfidence: match?.confidence || 0,
          matchReason: match?.reason || "未确认对应的现有分组"
        };
      })
    })).filter((scheme) => scheme.categories.length >= 2);
    if (!schemes.length) throw new Error("AI 没有生成可用的关注分组方案");
    for (const scheme of schemes) {
      if (!scheme.categories.some((category) => category.name === "待确认")) {
        scheme.categories.push({ name: "待确认", description: "信息不足或无法明确判断的账号", targetGroupId: null });
      }
    }
    return schemes;
  }

  async function generateSchemes() {
    if (!state.accounts.length) return;
    const licenseAccess = await prepareLicenseAccess();
    if (!licenseAccess) return;
    setBusy(true);
    setStep("scheme");
    updateFollowActivity({ title: "正在理解关注目录", detail: `结合 ${state.groups.filter((group) => group.id >= 0).length} 个现有分组生成方案` });
    try {
      const sample = state.accounts.slice(0, 180).map(compactAccount);
      const existing = state.groups.filter((group) => group.id >= 0).map((group) => ({ id: group.id, name: group.name, count: group.count }));
      const instruction = el.followInstructionInput.value.trim() || "按照账号主要内容和用途整理，分类清晰实用；无法判断的放入待确认。";
      const payload = await callAi([
        { role: "system", content: "你是B站关注整理助手。只返回JSON。给出3种不同粒度的分组方案，每个方案包含name、description、categories；每个category包含name、description、existingGroupId、existingGroupName、matchConfidence、matchReason。优先复用现有分组，仅当语义明确一致时填写 existingGroupId；不确定时留空，不要猜测。分组名不超过16个字符，必须包含待确认，不要凭空判断账号内容。" },
        { role: "user", content: JSON.stringify({ instruction, existingGroups: existing, accounts: sample }) }
      ]);
      state.schemes = normalizeSchemes(payload);
      await BiliLicense.consumeTrial("following", licenseAccess);
      state.schemeIndex = 0;
      state.assignments.clear();
      state.selected.clear();
      state.plan = [];
      state.classifiedInstruction = null;
      renderSchemes();
      renderCategoryEditor();
      el.followSetup.classList.add("is-hidden");
      el.followReviewPanel.classList.add("is-hidden");
      el.followExecutionPanel.classList.add("is-hidden");
      el.followSchemePanel.classList.remove("is-hidden");
      updateFollowActivity({ state: "complete", title: "关注分组方案已生成", detail: "已生成三套方案，可调整分类名称和实际写入分组" });
      showToast("已生成关注分组方案");
    } catch (error) {
      updateFollowActivity({ state: "error", title: "方案生成中断", detail: error.message || "请检查 AI 设置和网络连接" });
      showToast(error.message || "生成方案失败", true);
    } finally {
      setBusy(false);
    }
  }

  function renderSchemes() {
    el.followSchemes.replaceChildren();
    state.schemes.forEach((scheme, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `scheme-option${index === state.schemeIndex ? " is-selected" : ""}`;
      const categoryCount = scheme.categories.filter((category) => category.name !== "待确认").length;
      const title = createText("h4", "", `${scheme.name} · ${categoryCount} 组`);
      const description = createText("p", "", scheme.description || "可继续编辑分组名称和目标位置");
      const tags = document.createElement("div");
      tags.className = "scheme-tags";
      for (const category of scheme.categories.slice(0, 8)) tags.appendChild(createText("span", "", category.name));
      card.append(title, description, tags);
      card.addEventListener("click", () => {
        state.schemeIndex = index;
        renderSchemes();
        renderCategoryEditor();
      });
      el.followSchemes.appendChild(card);
    });
  }

  function destinationOptions(select, category) {
    select.replaceChildren(new Option(`新建分组：${category.name}`, "new"));
    for (const group of state.groups.filter((item) => item.id >= 0)) {
      select.appendChild(new Option(`现有分组：${group.name}`, String(group.id)));
    }
    select.value = category.targetGroupId === null ? "new" : String(category.targetGroupId);
  }

  function removeCategory(scheme, category) {
    if (category.name === "待确认") {
      showToast("“待确认”用于接住无法判断的账号，不能删除", true);
      return;
    }
    const regularCount = scheme.categories.filter((item) => item.name !== "待确认").length;
    if (regularCount <= 1) {
      showToast("至少保留一个可执行分组", true);
      return;
    }
    const removedName = category.name;
    scheme.categories = scheme.categories.filter((item) => item !== category);
    for (const [mid, assignment] of state.assignments) {
      if (assignment.category !== removedName) continue;
      state.assignments.set(mid, {
        ...assignment,
        category: "待确认",
        confidence: 0,
        reason: "原分组已删除，请重新确认",
        target: "new:待确认"
      });
      state.selected.delete(mid);
    }
    renderSchemes();
    renderCategoryEditor();
    showToast(`已删除分组“${removedName}”`);
  }

  function renderCategoryEditor() {
    const scheme = state.schemes[state.schemeIndex];
    el.followCategoryEditor.replaceChildren();
    const header = document.createElement("div");
    header.className = "category-edit-header";
    header.append(createText("span", "", "分组名称"), createText("span", "", "用途说明"), createText("span", "", "实际写入位置"), createText("span", "", "操作"));
    el.followCategoryEditor.appendChild(header);
    for (const category of scheme.categories) {
      const row = document.createElement("div");
      row.className = "category-edit-row";
      const name = document.createElement("input");
      name.value = category.name;
      name.maxLength = 16;
      name.disabled = category.name === "待确认";
      const description = document.createElement("input");
      description.value = category.description;
      const destination = document.createElement("select");
      destinationOptions(destination, category);
      name.addEventListener("input", () => {
        category.name = name.value.trim().slice(0, 16) || "未命名分组";
        if (destination.value === "new") destination.options[0].textContent = `新建分组：${category.name}`;
      });
      description.addEventListener("input", () => { category.description = description.value.trim().slice(0, 100); });
      destination.addEventListener("change", () => { category.targetGroupId = destination.value === "new" ? null : Number(destination.value); });
      const actions = document.createElement("div");
      actions.className = "category-edit-actions";
      const removeButton = createText("button", "category-delete-btn", category.name === "待确认" ? "保留兜底" : "删除");
      removeButton.type = "button";
      const regularCount = scheme.categories.filter((item) => item.name !== "待确认").length;
      removeButton.disabled = category.name === "待确认" || regularCount <= 1;
      removeButton.title = category.name === "待确认"
        ? "待确认用于接住 AI 无法判断的账号"
        : regularCount <= 1 ? "至少保留一个可执行分组" : `删除分组“${category.name}”`;
      removeButton.setAttribute("aria-label", removeButton.title);
      removeButton.addEventListener("click", () => removeCategory(scheme, category));
      actions.appendChild(removeButton);
      row.append(name, description, destination, actions);
      el.followCategoryEditor.appendChild(row);
    }
  }

  async function classifyAccounts() {
    const scheme = state.schemes[state.schemeIndex];
    if (!scheme) return;
    setBusy(true);
    state.assignments.clear();
    state.selected.clear();
    updateFollowActivity({ title: "AI 正在逐项分类", detail: `准备分析 ${state.accounts.length} 个账号`, current: 0, total: Math.max(state.accounts.length, 1) });
    try {
      const categoryData = scheme.categories.map((category) => ({ name: category.name, description: category.description }));
      const validNames = new Set(categoryData.map((category) => category.name));
      for (let offset = 0; offset < state.accounts.length; offset += 45) {
        const batch = state.accounts.slice(offset, offset + 45);
        el.followClassifyBtn.textContent = `正在分类 ${Math.min(offset + batch.length, state.accounts.length)}/${state.accounts.length}`;
        updateFollowActivity({ title: "AI 正在逐项分类", detail: `已完成 ${offset}/${state.accounts.length} 个账号，正在判断下一批`, current: offset, total: state.accounts.length });
        const payload = await callAi([
          { role: "system", content: "你是B站关注分类助手。只返回JSON对象，格式为assignments数组；每项必须包含mid、category、confidence(0到1)、reason。只能使用给定分组；证据不足时必须选择待确认，理由不超过40字。" },
          { role: "user", content: JSON.stringify({ categories: categoryData, accounts: batch.map(compactAccount) }) }
        ]);
        const assignments = Array.isArray(payload?.assignments) ? payload.assignments : [];
        const byMid = new Map(assignments.map((item) => [String(item.mid), item]));
        for (const account of batch) {
          const item = byMid.get(String(account.mid)) || {};
          const categoryName = validNames.has(String(item.category)) ? String(item.category) : "待确认";
          const category = scheme.categories.find((entry) => entry.name === categoryName) || scheme.categories.find((entry) => entry.name === "待确认");
          state.assignments.set(String(account.mid), {
            category: category.name,
            confidence: Math.max(0, Math.min(1, Number(item.confidence || 0))),
            reason: String(item.reason || "信息不足，等待人工确认").slice(0, 60),
            target: category.targetGroupId === null ? `new:${category.name}` : String(category.targetGroupId)
          });
        }
        updateFollowActivity({ title: "AI 正在逐项分类", detail: `第 ${Math.floor(offset / 45) + 1} 批已完成`, current: Math.min(offset + batch.length, state.accounts.length), total: state.accounts.length });
      }
      state.selected.clear();
      state.classifiedInstruction = el.followInstructionInput.value.trim();
      state.categoryFilter = "all";
      renderReview();
      el.followSchemePanel.classList.add("is-hidden");
      el.followReviewPanel.classList.remove("is-hidden");
      setStep("review");
      updateFollowActivity({ state: "complete", title: "关注分类完成", detail: `${state.assignments.size} 个结果已进入人工复核`, current: state.accounts.length, total: state.accounts.length });
      showToast("分类完成，请人工复核");
    } catch (error) {
      updateFollowActivity({ state: "error", title: "关注分类中断", detail: error.message || "请检查 AI 设置和网络连接" });
      showToast(error.message || "关注分类失败", true);
    } finally {
      el.followClassifyBtn.textContent = "开始分类";
      setBusy(false);
    }
  }

  function filteredAccounts() {
    const query = el.followSearchInput.value.trim().toLowerCase();
    return state.accounts.filter((account) => {
      const assignment = state.assignments.get(String(account.mid));
      if (!assignment) return false;
      if (state.categoryFilter !== "all" && assignment.category !== state.categoryFilter) return false;
      return !query || `${account.name} ${account.sign} ${account.mid}`.toLowerCase().includes(query);
    });
  }

  function renderCategoryRail() {
    const scheme = state.schemes[state.schemeIndex];
    el.followCategoryRail.replaceChildren();
    const entries = [{ name: "all", label: "全部结果" }, ...scheme.categories.map((category) => ({ name: category.name, label: category.name }))];
    for (const entry of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.classList.toggle("is-active", state.categoryFilter === entry.name);
      const count = entry.name === "all" ? state.assignments.size : [...state.assignments.values()].filter((item) => item.category === entry.name).length;
      button.append(createText("span", "", entry.label), createText("small", "", String(count)));
      button.addEventListener("click", () => { state.categoryFilter = entry.name; state.reviewPage = 0; renderReview(); });
      el.followCategoryRail.appendChild(button);
    }
  }

  function buildTargetSelect(account, assignment) {
    const select = document.createElement("select");
    select.className = assignment.target.startsWith("new:") ? "destination-select is-new" : "destination-select is-existing";
    const scheme = state.schemes[state.schemeIndex];
    const representedTargets = new Set();
    for (const [index, category] of scheme.categories.filter((item) => item.name !== "待确认").entries()) {
      const target = category.targetGroupId === null ? `new:${category.name}` : String(category.targetGroupId);
      const targetLabel = category.targetGroupId === null ? "新建分组" : `现有：${groupName(category.targetGroupId)}`;
      const option = new Option(`${category.name} → ${targetLabel}`, `category:${index}`);
      option.dataset.target = target;
      option.dataset.category = category.name;
      option.selected = category.name === assignment.category;
      representedTargets.add(target);
      select.appendChild(option);
    }
    for (const group of state.groups.filter((item) => item.id >= 0 && !representedTargets.has(String(item.id)))) {
      const option = new Option(`其他现有分组：${group.name}`, `existing:${group.id}`);
      option.dataset.target = String(group.id);
      option.dataset.category = group.name;
      option.selected = String(assignment.target) === String(group.id) && !scheme.categories.some((category) => category.name === assignment.category);
      select.appendChild(option);
    }
    if (assignment.category === "待确认") {
      const pending = new Option("待确认（不会执行）", "pending", true, true);
      select.insertBefore(pending, select.firstChild);
    }
    select.addEventListener("change", () => {
      const option = select.selectedOptions[0];
      if (!option?.dataset.target) return;
      assignment.target = option.dataset.target;
      assignment.category = option.dataset.category || assignment.category;
      assignment.confidence = 1;
      assignment.reason = "用户指定实际目标分组";
      state.selected.add(String(account.mid));
      select.className = assignment.target.startsWith("new:") ? "destination-select is-new" : "destination-select is-existing";
      renderReview();
    });
    return select;
  }

  function renderReview() {
    renderCategoryRail();
    updateBatchCategoryOptions();
    el.followReviewBody.replaceChildren();
    const allAccounts = filteredAccounts();
    const pageSize = 50;
    const pageCount = Math.max(1, Math.ceil(allAccounts.length / pageSize));
    state.reviewPage = Math.min(state.reviewPage, pageCount - 1);
    const accounts = allAccounts.slice(state.reviewPage * pageSize, (state.reviewPage + 1) * pageSize);
    for (const account of accounts) {
      const mid = String(account.mid);
      const assignment = state.assignments.get(mid);
      const row = document.createElement("tr");
      const checkboxCell = document.createElement("td");
      checkboxCell.className = "checkbox-cell";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = state.selected.has(mid);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) state.selected.add(mid); else state.selected.delete(mid);
        updateReviewSummary();
      });
      checkboxCell.appendChild(checkbox);

      const userCell = document.createElement("td");
      const user = document.createElement("div");
      user.className = "user-cell";
      const avatar = document.createElement("img");
      avatar.className = "avatar";
      avatar.src = account.face || "assets/brand-mark.png";
      avatar.alt = "";
      avatar.referrerPolicy = "no-referrer";
      const copy = document.createElement("div");
      const link = createText("a", "user-name", account.name);
      link.href = `https://space.bilibili.com/${mid}`;
      link.target = "_blank";
      link.rel = "noreferrer";
      copy.append(link, createText("span", "user-mid", `${mid} · ${String(account.sign || "无签名").slice(0, 34)}`));
      user.append(avatar, copy);
      userCell.appendChild(user);

      const current = document.createElement("td");
      current.textContent = accountGroupIds(account).map(groupName).join("、");
      const category = createText("td", "", assignment.category);
      const target = document.createElement("td");
      target.appendChild(buildTargetSelect(account, assignment));
      const confidence = createText("td", `confidence ${assignment.confidence >= 0.75 ? "is-high" : assignment.confidence < 0.45 ? "is-low" : ""}`, `${Math.round(assignment.confidence * 100)}%`);
      const reason = createText("td", "", assignment.reason);
      row.append(checkboxCell, userCell, current, category, target, confidence, reason);
      el.followReviewBody.appendChild(row);
    }
    const start = allAccounts.length ? state.reviewPage * pageSize + 1 : 0;
    const end = state.reviewPage * pageSize + accounts.length;
    el.followReviewCount.textContent = `显示 ${start}-${end} · 共 ${allAccounts.length} 项`;
    el.followReviewPrevBtn.disabled = state.running || state.reviewPage === 0;
    el.followReviewNextBtn.disabled = state.running || state.reviewPage >= pageCount - 1;
    el.followReviewPageText.textContent = `第 ${state.reviewPage + 1} / ${pageCount} 页`;
    updateReviewSummary();
  }

  function updateReviewSummary() {
    const selected = [...state.selected].filter((mid) => state.assignments.has(mid));
    el.followSelectionSummary.textContent = `已选择 ${selected.length} 项`;
    const executable = state.accounts.filter((account) => state.assignments.get(String(account.mid))?.category !== "待确认");
    setMetric(el.followChangeCount, executable.length, "项");
    const targets = new Set(executable.map((account) => state.assignments.get(String(account.mid))?.target).filter(Boolean));
    el.followTargetCount.textContent = targets.size ? `将写入 ${targets.size} 个目标分组` : "尚未选择变更";
    const executableCount = executable.length;
    el.followPreviewBtn.disabled = state.running || executableCount === 0;
    el.followPreviewBtn.textContent = el.followOperationModeSelect.value === "copy" ? "开始复制" : "开始移动";
    el.followApplyCategoryBtn.disabled = state.running || selected.length === 0 || !el.followBatchCategorySelect.value;
  }

  function updateBatchCategoryOptions() {
    const previous = el.followBatchCategorySelect.value;
    const scheme = state.schemes[state.schemeIndex];
    el.followBatchCategorySelect.replaceChildren(new Option("选择目标分类", ""));
    for (const category of scheme.categories.filter((item) => item.name !== "待确认")) {
      el.followBatchCategorySelect.appendChild(new Option(category.name, category.name));
    }
    if ([...el.followBatchCategorySelect.options].some((option) => option.value === previous)) {
      el.followBatchCategorySelect.value = previous;
    }
  }

  function applyBatchCategory() {
    const categoryName = el.followBatchCategorySelect.value;
    const scheme = state.schemes[state.schemeIndex];
    const category = scheme?.categories.find((item) => item.name === categoryName && item.name !== "待确认");
    if (!category || !state.selected.size) return;
    let changed = 0;
    for (const mid of state.selected) {
      const assignment = state.assignments.get(mid);
      if (!assignment) continue;
      assignment.category = category.name;
      assignment.confidence = 1;
      assignment.reason = "用户批量调整分类";
      assignment.target = category.targetGroupId === null ? `new:${category.name}` : String(category.targetGroupId);
      changed += 1;
    }
    state.selected.clear();
    renderReview();
    showToast(`已将 ${changed} 个账号调整到“${category.name}”`);
  }

  function changeSelection(mode) {
    const accounts = filteredAccounts();
    for (const account of accounts) {
      const mid = String(account.mid);
      if (mode === "all") state.selected.add(mid);
      else if (state.selected.has(mid)) state.selected.delete(mid);
      else state.selected.add(mid);
    }
    renderReview();
  }

  async function saveSnapshot(snapshot) {
    const snapshots = await readStorage(STORAGE_KEYS.snapshots, []);
    const next = [snapshot, ...snapshots.filter((item) => item.id !== snapshot.id)].slice(0, 100);
    await writeStorage(STORAGE_KEYS.snapshots, next);
    renderHistory();
  }

  async function previewPlan() {
    const plan = [];
    for (const account of state.accounts) {
      const mid = String(account.mid);
      const assignment = state.assignments.get(mid);
      if (!assignment || assignment.category === "待确认") continue;
      plan.push({
        mid,
        name: account.name,
        beforeTagIds: accountGroupIds(account),
        target: assignment.target,
        category: assignment.category,
        confidence: assignment.confidence,
        reason: assignment.reason,
        status: "waiting"
      });
    }
    if (!plan.length) {
      showToast("没有可执行的已确认变更", true);
      return;
    }
    state.plan = plan;
    el.followRollbackProgress.classList.add("is-hidden");
    const createdAt = new Date().toISOString();
    state.snapshot = {
      id: `follow-${Date.now()}`,
      createdAt,
      accountMid: null,
      mode: el.followOperationModeSelect.value,
      status: "prepared",
      items: plan.map((item) => ({ ...item })),
      completed: [],
      createdGroups: []
    };
    await saveSnapshot(state.snapshot);
    el.followSnapshotId.textContent = "已建立，可随时回退";
    el.followSnapshotTime.textContent = `创建于 ${new Date(state.snapshot.createdAt).toLocaleString("zh-CN")}`;
    el.followWaitingCount.textContent = String(plan.length);
    el.followVerifyingCount.textContent = "0";
    el.followVerifiedCount.textContent = "0";
    el.followFailedCount.textContent = "0";
    el.followReviewPanel.classList.add("is-hidden");
    el.followExecutionPanel.classList.remove("is-hidden");
    el.followExecutionText.textContent = `已准备 ${plan.length} 项变更，执行前会保存快照`;
    el.followExecuteBtn.textContent = "开始执行";
    el.followExecuteBtn.disabled = false;
    setExecutionStage("Prepare");
    setStep("execute");
    return true;
  }

  function desiredTags(beforeTagIds, targetId, mode) {
    const before = [...new Set((beforeTagIds || []).map(Number).filter(Number.isInteger))];
    const special = before.includes(-10);
    const ordinary = before.filter((id) => id > 0);
    let next;
    if (mode === "copy") {
      next = targetId > 0 ? [...new Set([...ordinary, targetId])] : ordinary;
      if (!next.length) next = [0];
    } else {
      next = targetId > 0 ? [targetId] : [0];
    }
    if (special) next.push(-10);
    return [...new Set(next)];
  }

  function setExecutionStage(stage) {
    const order = ["Prepare", "Create", "Write", "Verify", "Report"];
    const active = order.indexOf(stage);
    order.forEach((name, index) => {
      const node = el[`followExec${name}`];
      node.classList.toggle("is-active", index === active);
      node.classList.toggle("is-done", index < active);
    });
  }

  function completeExecutionStages() {
    for (const name of ["Prepare", "Create", "Write", "Verify", "Report"]) {
      const node = el[`followExec${name}`];
      node.classList.remove("is-active");
      node.classList.add("is-done");
    }
  }

  async function executePlan() {
    if (!state.snapshot || state.running) return;
    if (await safetyBlocked()) return;
    const profile = BiliTaskSafety.PROFILES[(await safetySettings()).profile];
    if (!confirm(`执行前检查\n· 待处理：${state.plan.length} 项\n· 执行节奏：${profile.label}模式\n· 回退记录：本机逐项保存\n\n确认开始整理？每项写入后都会回查验证。`)) return;
    setBusy(true, "正在准备关注分组");
    state.pauseRequested = false;
    el.followExecuteBtn.disabled = true;
    el.followPauseBtn.disabled = false;
    state.snapshot.status = "running";
    try {
      setExecutionStage("Create");
      const groupMap = new Map(state.groups.map((group) => [group.name, group.id]));
      const newNames = [...new Set(state.plan.map((item) => item.target.startsWith("new:") ? item.target.slice(4) : "").filter(Boolean))];
      for (const name of newNames) {
        if (state.pauseRequested) break;
        if (!groupMap.has(name)) {
          el.followExecutionText.textContent = `正在创建分组：${name}`;
          const group = await sendToBili("createFollowTag", { name });
          groupMap.set(name, group.id);
          state.groups.push(group);
          state.snapshot.createdGroups.push({ id: group.id, name: group.name });
          await saveSnapshot(state.snapshot);
          await waitForSafePace(state.snapshot.createdGroups.length);
        }
      }
      await saveSnapshot(state.snapshot);
      setExecutionStage("Write");
      let verified = state.snapshot.completed.length;
      let failed = 0;
      for (let index = 0; index < state.plan.length; index += 1) {
        if (state.pauseRequested) break;
        const item = state.plan[index];
        if (state.snapshot.completed.some((entry) => entry.mid === item.mid)) continue;
        const targetId = item.target.startsWith("new:") ? groupMap.get(item.target.slice(4)) : Number(item.target);
        if (!Number.isInteger(targetId)) throw new Error(`无法确定“${item.name}”的目标分组`);
        const tags = desiredTags(item.beforeTagIds, targetId, state.snapshot.mode);
        el.followExecutionText.textContent = `正在整理 ${index + 1}/${state.plan.length}：${item.name}`;
        el.followWaitingCount.textContent = String(state.plan.length - index);
        el.followVerifyingCount.textContent = "1";
        setExecutionStage("Verify");
        try {
          const result = await sendToBili("setFollowTags", { mid: item.mid, tagIds: tags });
          if (!result.ok) throw new Error(result.message || "分组回查未通过");
          state.snapshot.completed.push({ ...item, afterTagIds: tags, targetId });
          verified += 1;
          el.followVerifiedCount.textContent = String(verified);
          await saveSnapshot(state.snapshot);
        } catch (error) {
          failed += 1;
          item.status = "failed";
          item.error = error.message;
          el.followFailedCount.textContent = String(failed);
          state.pauseRequested = true;
          if (BiliTaskSafety.isRiskError(error)) await pauseForRisk(error);
          showToast(`“${item.name}”整理失败，任务已暂停`, true);
        } finally {
          el.followVerifyingCount.textContent = "0";
        }
        if (!state.pauseRequested) {
          setExecutionStage("Write");
          await waitForSafePace(state.snapshot.completed.length);
        }
      }
      state.snapshot.status = state.pauseRequested ? "paused" : "completed";
      await saveSnapshot(state.snapshot);
      setExecutionStage("Report");
      if (!state.pauseRequested) completeExecutionStages();
      el.followWaitingCount.textContent = String(Math.max(0, state.plan.length - state.snapshot.completed.length));
      el.followExecutionText.textContent = state.pauseRequested
        ? `已暂停：成功 ${state.snapshot.completed.length} 项，可继续检查或回退`
        : `整理完成：${state.snapshot.completed.length} 项均已回查生效`;
      el.followExecuteBtn.textContent = state.pauseRequested ? "继续执行" : "执行完成";
      el.followExecuteBtn.disabled = !state.pauseRequested;
      el.followRollbackBtn.disabled = state.snapshot.completed.length === 0;
    } catch (error) {
      state.snapshot.status = "paused";
      await saveSnapshot(state.snapshot);
      showToast(error.message || "关注整理执行失败", true);
      el.followExecutionText.textContent = `执行暂停：${error.message}`;
      el.followExecuteBtn.textContent = "继续执行";
      el.followExecuteBtn.disabled = false;
      el.followRollbackBtn.disabled = state.snapshot.completed.length === 0;
    } finally {
      el.followPauseBtn.disabled = true;
      setBusy(false);
    }
  }

  async function rollbackSnapshot(snapshot) {
    if (!snapshot?.completed?.length || state.running) return;
    if (await safetyBlocked()) return;
    const recordTime = new Date(snapshot.createdAt).toLocaleString("zh-CN");
    const alreadyRestored = new Set((snapshot.rolledBackMids || []).map(String));
    const pending = [...snapshot.completed].reverse().filter((item) => !alreadyRestored.has(String(item.mid)));
    if (!pending.length) return;
    if (!confirm(`确认回退 ${recordTime} 的 ${pending.length} 项关注分组变更？`)) return;
    el.followExecutionPanel.classList.remove("is-hidden");
    setStep("execute");
    const updateRollbackProgress = ({ status, current, processed, total, success, failed, progressState = "running" }) => {
      const percent = total ? Math.round((processed / total) * 100) : 0;
      el.followRollbackProgress.classList.remove("is-hidden");
      el.followRollbackProgress.dataset.state = progressState;
      el.followRollbackStatus.textContent = status;
      el.followRollbackPercent.textContent = `${percent}%`;
      el.followRollbackFill.style.width = `${percent}%`;
      el.followRollbackFill.parentElement.setAttribute("aria-valuenow", String(percent));
      el.followRollbackCurrent.textContent = current;
      el.followRollbackStats.textContent = `已处理 ${processed}/${total} · 成功 ${success} · 失败 ${failed}`;
    };
    setBusy(true, `正在回退 ${recordTime} 的关注整理`);
    let restored = 0;
    let failed = 0;
    let currentName = "正在读取回退记录";
    snapshot.status = "rollingBack";
    snapshot.rolledBackMids = [...alreadyRestored];
    updateRollbackProgress({ status: "正在回退关注整理", current: currentName, processed: 0, total: pending.length, success: 0, failed: 0 });
    try {
      for (const item of pending) {
        currentName = item.name || `UID ${item.mid}`;
        el.followExecutionText.textContent = `正在恢复：${currentName}`;
        updateRollbackProgress({ status: "正在逐项恢复原始分组", current: `当前：${currentName}`, processed: restored, total: pending.length, success: restored, failed });
        const result = await sendToBili("setFollowTags", { mid: item.mid, tagIds: item.beforeTagIds });
        if (!result.ok) throw new Error(result.message || `${currentName} 回退后验证失败`);
        restored += 1;
        snapshot.rolledBackMids.push(String(item.mid));
        snapshot.restoredCount = snapshot.rolledBackMids.length;
        await saveSnapshot(snapshot);
        updateRollbackProgress({ status: "正在逐项恢复原始分组", current: `已确认：${currentName}`, processed: restored, total: pending.length, success: restored, failed });
        await waitForSafePace(restored);
      }
      snapshot.status = "rolledBack";
      snapshot.rolledBackAt = new Date().toISOString();
      snapshot.restoredCount = restored;
      await saveSnapshot(snapshot);
      if (state.snapshot?.id === snapshot.id) el.followRollbackBtn.disabled = true;
      el.followExecutionText.textContent = `回退完成：已恢复 ${restored} 个账号的原始分组`;
      updateRollbackProgress({ status: "回退完成", current: "所有账号均已回查确认", processed: pending.length, total: pending.length, success: restored, failed: 0, progressState: "complete" });
      showToast(`已回退 ${restored} 项关注分组变更`);
    } catch (error) {
      failed = 1;
      snapshot.status = "rollbackFailed";
      snapshot.rollbackError = error.message;
      await saveSnapshot(snapshot);
      if (BiliTaskSafety.isRiskError(error)) await pauseForRisk(error);
      el.followExecutionText.textContent = `回退暂停：${error.message}`;
      updateRollbackProgress({ status: "回退已暂停", current: `停在：${currentName}`, processed: restored + failed, total: pending.length, success: restored, failed, progressState: "paused" });
      showToast(`回退已暂停：${error.message}`, true);
    } finally {
      setBusy(false);
    }
  }

  async function deleteSnapshot(snapshot) {
    const snapshotId = snapshot?.id;
    if (!snapshotId) return;
    const recordTime = new Date(snapshot.createdAt).toLocaleString("zh-CN");
    if (!confirm(`确认删除 ${recordTime} 的关注整理回退记录？删除后无法再从工具中执行该次回退。`)) return;
    const snapshots = await readStorage(STORAGE_KEYS.snapshots, []);
    await writeStorage(STORAGE_KEYS.snapshots, snapshots.filter((item) => item.id !== snapshotId));
    if (state.snapshot?.id === snapshotId) {
      state.snapshot = null;
      el.followRollbackBtn.disabled = true;
      el.followSnapshotId.textContent = "尚未建立";
      el.followSnapshotTime.textContent = "执行前自动保存";
    }
    renderHistory();
  }

  async function renderHistory() {
    const snapshots = await readStorage(STORAGE_KEYS.snapshots, []);
    el.followHistoryList.replaceChildren();
    el.followHistoryPanel.classList.toggle("is-hidden", snapshots.length === 0);
    if (!snapshots.length) return;
    const pageSize = 8;
    const pageCount = Math.ceil(snapshots.length / pageSize);
    state.historyPage = Math.min(state.historyPage, pageCount - 1);
    const pageSnapshots = snapshots.slice(state.historyPage * pageSize, (state.historyPage + 1) * pageSize);
    for (const snapshot of pageSnapshots) {
      const completed = snapshot.completed?.length || 0;
      const total = snapshot.items?.length || 0;
      const restored = new Set((snapshot.rolledBackMids || []).map(String)).size;
      const available = snapshot.status === "rolledBack" ? 0 : Math.max(0, completed - restored);
      const statusMap = { prepared: "待执行", running: "执行中", paused: "已暂停", completed: "整理完成", rollingBack: "回退中", rolledBack: "已回退", rollbackFailed: "回退未完成" };
      const row = document.createElement("div");
      row.className = "favorite-history-row";
      const title = document.createElement("div");
      title.className = "favorite-history-copy";
      title.append(createText("strong", "", new Date(snapshot.createdAt).toLocaleString("zh-CN")), createText("small", "", statusMap[snapshot.status] || "未完成"));
      const detail = document.createElement("div");
      detail.className = "favorite-history-copy";
      detail.append(createText("strong", "", "关注分组整理"), createText("small", "", snapshot.mode === "copy" ? "加入目标并保留原分组" : "移动到目标分组"));
      const count = document.createElement("div");
      count.className = "favorite-history-copy";
      count.append(createText("strong", "", `${available} 项可回退`), createText("small", "", restored ? `已回退 ${restored} 项 · 原任务成功 ${completed}/${total}` : `成功 ${completed}/${total}`));
      const actions = document.createElement("div");
      actions.className = "favorite-history-actions";
      const rollback = createText("button", "button button-danger-soft", available ? "回退这次整理" : "已全部回退");
      rollback.type = "button";
      rollback.disabled = available === 0 || state.running;
      rollback.addEventListener("click", () => rollbackSnapshot(snapshot));
      const remove = createText("button", "button button-ghost", "删除记录");
      remove.type = "button";
      remove.disabled = state.running;
      remove.addEventListener("click", () => deleteSnapshot(snapshot));
      actions.append(rollback, remove);
      row.append(title, detail, count, actions);
      el.followHistoryList.appendChild(row);
    }
    const pager = document.createElement("div");
    pager.className = "history-pager";
    const previous = createText("button", "button button-ghost", "上一页");
    const next = createText("button", "button button-ghost", "下一页");
    previous.disabled = state.historyPage === 0;
    next.disabled = state.historyPage >= pageCount - 1;
    previous.addEventListener("click", () => { state.historyPage -= 1; renderHistory(); });
    next.addEventListener("click", () => { state.historyPage += 1; renderHistory(); });
    pager.append(previous, createText("span", "", `第 ${state.historyPage + 1} / ${pageCount} 页 · 共 ${snapshots.length} 条`), next);
    el.followHistoryList.appendChild(pager);
  }

  function showPromptEditor() {
    el.followSetup.classList.remove("is-hidden");
    el.followSchemePanel.classList.add("is-hidden");
    el.followReviewPanel.classList.add("is-hidden");
    el.followExecutionPanel.classList.add("is-hidden");
    setStep(state.accounts.length ? "scheme" : "scan");
  }

  function bindEvents() {
    el.followScanBtn.addEventListener("click", scanFollowing);
    el.followGenerateBtn.addEventListener("click", generateSchemes);
    el.followRegenerateBtn.addEventListener("click", generateSchemes);
    el.followBackPromptBtn.addEventListener("click", showPromptEditor);
    el.followReviewBackBtn.addEventListener("click", showPromptEditor);
    el.followClassifyBtn.addEventListener("click", classifyAccounts);
    el.followSearchInput.addEventListener("input", () => { state.reviewPage = 0; renderReview(); });
    el.followReviewPrevBtn.addEventListener("click", () => { state.reviewPage -= 1; renderReview(); });
    el.followReviewNextBtn.addEventListener("click", () => { state.reviewPage += 1; renderReview(); });
    el.followSelectAllBtn.addEventListener("click", () => changeSelection("all"));
    el.followInvertSelectionBtn.addEventListener("click", () => changeSelection("invert"));
    el.followBatchCategorySelect.addEventListener("change", updateReviewSummary);
    el.followApplyCategoryBtn.addEventListener("click", applyBatchCategory);
    el.followInstructionInput.addEventListener("input", () => setStep("scheme"));
    el.followPreviewBtn.addEventListener("click", async () => { if (await previewPlan()) await executePlan(); });
    el.followExecuteBtn.addEventListener("click", executePlan);
    el.followPauseBtn.addEventListener("click", () => {
      state.pauseRequested = true;
      el.followPauseBtn.disabled = true;
      showToast("将在当前账号验证完成后暂停");
    });
    el.followRollbackBtn.addEventListener("click", () => rollbackSnapshot(state.snapshot));
    el.followExportPlanBtn.addEventListener("click", () => downloadJson(`bili-following-plan-${Date.now()}.json`, state.snapshot || { items: state.plan }));
    el.followOperationModeSelect.addEventListener("change", () => {
      el.followOperationDescription.textContent = el.followOperationModeSelect.value === "copy"
        ? "保留现有普通分组，并额外加入目标分组。"
        : "保留特别关注，只替换普通分组。";
      el.followPreviewBtn.textContent = el.followOperationModeSelect.value === "copy" ? "开始复制" : "开始移动";
    });
    for (const step of steps) {
      const activate = () => navigateToStep(step.dataset.followStep);
      step.addEventListener("click", activate);
      step.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        activate();
      });
    }
  }

  async function init() {
    if (state.initialized) return;
    state.initialized = true;
    bindEvents();
    await renderHistory();
    try {
      await loadGroups();
      const snapshots = await readStorage(STORAGE_KEYS.snapshots, []);
      const latest = snapshots.find((snapshot) => ["prepared", "running", "paused"].includes(snapshot.status) && Array.isArray(snapshot.items));
      if (latest) {
        state.snapshot = latest;
        state.plan = latest.items.map((item) => ({ ...item }));
        el.followSetup.classList.add("is-hidden");
        el.followSchemePanel.classList.add("is-hidden");
        el.followReviewPanel.classList.add("is-hidden");
        el.followExecutionPanel.classList.remove("is-hidden");
        el.followSnapshotId.textContent = "已恢复，可继续执行";
        el.followSnapshotTime.textContent = `创建于 ${new Date(latest.createdAt).toLocaleString("zh-CN")}`;
        el.followWaitingCount.textContent = String(Math.max(0, state.plan.length - latest.completed.length));
        el.followVerifiedCount.textContent = String(latest.completed.length);
        el.followVerifyingCount.textContent = "0";
        el.followFailedCount.textContent = String(state.plan.filter((item) => item.status === "failed").length);
        el.followExecutionText.textContent = `已恢复未完成任务 · 已确认 ${latest.completed.length}/${state.plan.length}`;
        el.followExecuteBtn.textContent = latest.status === "prepared" ? "开始执行" : "继续执行";
        el.followExecuteBtn.disabled = false;
        el.followRollbackBtn.disabled = latest.completed.length === 0;
        setExecutionStage(latest.status === "prepared" ? "Prepare" : "Write");
        setStep("execute");
      }
    } catch (error) {
      showToast(error.message || "读取关注分组失败", true);
    }
  }

  window.addEventListener("following-organizer:shown", init);
})();
