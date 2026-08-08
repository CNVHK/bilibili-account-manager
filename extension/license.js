(() => {
  "use strict";

  const STORAGE_KEYS = {
    entitlement: "license.entitlement.v1",
    trials: "license.trials.v1"
  };
  const SUPPORT_QQ = "";
  const TRIAL_LIMIT = 50;
  const FEATURES = ["favorites", "following"];
  const CHANNEL = "bili-account-manager";
  let publicKeyPromise = null;

  const $ = (selector) => document.querySelector(selector);

  function decodeBase64url(value) {
    const normalized = String(value).replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const binary = atob(padded);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }

  function encodeBase64url(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }

  function isCanonicalBase64url(value) {
    return /^[A-Za-z0-9_-]+$/.test(value) && encodeBase64url(decodeBase64url(value)) === value;
  }

  function decodeJson(value) {
    return JSON.parse(new TextDecoder().decode(decodeBase64url(value)));
  }

  async function readStorage(key, fallback) {
    const result = await chrome.storage.local.get(key);
    return result[key] ?? fallback;
  }

  async function writeStorage(key, value) {
    await chrome.storage.local.set({ [key]: value });
  }

  async function publicKey() {
    if (!publicKeyPromise) {
      publicKeyPromise = fetch(chrome.runtime.getURL("assets/license-public-key.json"))
        .then((response) => {
          if (!response.ok) throw new Error("授权公钥读取失败");
          return response.json();
        })
        .then((jwk) => crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]));
    }
    return publicKeyPromise;
  }

  async function verifyToken(token) {
    const normalized = String(token || "").trim();
    const parts = normalized.split(".");
    if (parts.length !== 3 || parts[0] !== "BAM1") return { valid: false, error: "激活码格式不正确" };
    try {
      if (!isCanonicalBase64url(parts[1]) || !isCanonicalBase64url(parts[2])) {
        return { valid: false, error: "激活码编码不规范" };
      }
      const payload = decodeJson(parts[1]);
      const valid = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        await publicKey(),
        decodeBase64url(parts[2]),
        new TextEncoder().encode(`BAM1.${parts[1]}`)
      );
      if (!valid) return { valid: false, error: "激活码签名无效" };
      if (payload.v !== 1 || payload.plan !== "beta-pro" || payload.lifetime !== true || !payload.id || !Number.isFinite(Number(payload.iat)) || !/^\d{1,20}$/.test(String(payload.biliMid || ""))) {
        return { valid: false, error: "这个授权版本不受支持" };
      }
      return { valid: true, payload, token: normalized };
    } catch (_error) {
      return { valid: false, error: "激活码内容无法解析" };
    }
  }

  async function currentBiliMid() {
    const response = await chrome.runtime.sendMessage({ channel: CHANNEL, type: "getSession" });
    if (!response?.ok || !response.data?.mid) throw new Error(response?.error || "请先连接并登录 B站账号");
    return String(response.data.mid);
  }

  async function entitlement() {
    const saved = await readStorage(STORAGE_KEYS.entitlement, null);
    if (!saved?.token) return { active: false };
    const result = await verifyToken(saved.token);
    if (!result.valid) return { active: false, error: result.error };
    try {
      const currentMid = await currentBiliMid();
      const accountMismatch = currentMid !== String(result.payload.biliMid);
      return { active: !accountMismatch, accountMismatch, currentMid, ...result.payload, token: result.token, activatedAt: saved.activatedAt };
    } catch (error) {
      return { active: false, accountUnavailable: true, ...result.payload, token: result.token, activatedAt: saved.activatedAt, error: error.message };
    }
  }

  async function activate(token) {
    const result = await verifyToken(token);
    if (!result.valid) throw new Error(result.error);
    const currentMid = await currentBiliMid();
    if (currentMid !== String(result.payload.biliMid)) {
      throw new Error(`此激活码绑定 UID ${result.payload.biliMid}，当前登录 UID 为 ${currentMid}`);
    }
    await writeStorage(STORAGE_KEYS.entitlement, { token: result.token, activatedAt: Date.now() });
    window.dispatchEvent(new CustomEvent("license:changed"));
    return result.payload;
  }

  async function deactivate() {
    await chrome.storage.local.remove(STORAGE_KEYS.entitlement);
    window.dispatchEvent(new CustomEvent("license:changed"));
  }

  function normalizeTrialRecord(record) {
    if (!record || typeof record !== "object") return null;
    const uses = record.uses && typeof record.uses === "object" ? { ...record.uses } : {};
    if (record.sourceHash && !uses[record.sourceHash]) {
      uses[record.sourceHash] = { itemCount: Math.max(0, Number(record.itemCount) || 0), consumedAt: record.consumedAt || 0 };
    }
    const counted = Object.values(uses).reduce((total, use) => total + Math.max(0, Number(use?.itemCount) || 0), 0);
    const consumedCount = Math.min(TRIAL_LIMIT, Math.max(0, Number(record.consumedCount) || counted));
    return { consumedCount, uses };
  }

  function normalizeTrials(value) {
    const source = value && typeof value === "object" ? value : {};
    return Object.fromEntries(FEATURES.map((feature) => [feature, normalizeTrialRecord(source[feature])]));
  }

  function trialRemaining(record) {
    return Math.max(0, TRIAL_LIMIT - (record?.consumedCount || 0));
  }

  async function sourceHash(ids) {
    const text = ids.map(String).join("|");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
  }

  async function authorize(feature, itemIds) {
    if (!FEATURES.includes(feature)) throw new Error("未知的授权功能");
    const current = await entitlement();
    if (current.active) return { allowed: true, mode: "pro", limit: Number.POSITIVE_INFINITY, itemIds: [...itemIds] };
    if (current.accountMismatch) return { allowed: false, reason: "account-mismatch", boundMid: current.biliMid, currentMid: current.currentMid };
    if (current.accountUnavailable && current.id) return { allowed: false, reason: "account-unavailable", boundMid: current.biliMid };
    const allIds = [...itemIds];
    if (!allIds.length) return { allowed: false, reason: "empty" };
    const hash = await sourceHash(allIds);
    const trials = normalizeTrials(await readStorage(STORAGE_KEYS.trials, {}));
    const record = trials[feature];
    const previousUse = record?.uses?.[hash];
    if (previousUse) {
      const count = Math.min(allIds.length, Math.max(0, Number(previousUse.itemCount) || 0));
      return { allowed: count > 0, mode: "trial", limit: count, itemIds: allIds.slice(0, count), sourceHash: hash, needsConsume: false, remaining: trialRemaining(record) };
    }
    const remaining = trialRemaining(record);
    if (remaining > 0) {
      const scopedIds = allIds.slice(0, remaining);
      return { allowed: true, mode: "trial", limit: remaining, itemIds: scopedIds, sourceHash: hash, needsConsume: true, remaining };
    }
    return { allowed: false, reason: "trial-used", mode: "free" };
  }

  async function consumeTrial(feature, access) {
    if (access?.mode !== "trial" || !access.needsConsume) return;
    const trials = normalizeTrials(await readStorage(STORAGE_KEYS.trials, {}));
    const current = trials[feature] || { consumedCount: 0, uses: {} };
    if (current.uses[access.sourceHash]) return;
    const itemCount = Math.min(trialRemaining(current), access.itemIds.length);
    if (!itemCount) return;
    current.uses[access.sourceHash] = { itemCount, consumedAt: Date.now() };
    current.consumedCount = Math.min(TRIAL_LIMIT, current.consumedCount + itemCount);
    trials[feature] = current;
    await writeStorage(STORAGE_KEYS.trials, trials);
    window.dispatchEvent(new CustomEvent("license:changed"));
  }

  async function status() {
    return {
      entitlement: await entitlement(),
      trials: normalizeTrials(await readStorage(STORAGE_KEYS.trials, {})),
      trialLimit: TRIAL_LIMIT
    };
  }

  function featureName(feature) {
    return feature === "following" ? "AI 关注整理" : "AI 收藏整理";
  }

  async function populatePurchaseIdentity() {
    const output = $("#licensePurchaseUid");
    const copyButton = $("#licenseCopyUidBtn");
    if (!output) return;
    try {
      const mid = await currentBiliMid();
      output.textContent = `UID ${mid}`;
      output.dataset.mid = mid;
      if (copyButton) copyButton.disabled = false;
    } catch (_error) {
      output.textContent = "请先连接并登录 B站";
      delete output.dataset.mid;
      if (copyButton) copyButton.disabled = true;
    }
  }

  function updateSupportUi() {
    const value = $("#licenseSupportValue");
    const button = $("#licenseSupportBtn");
    if (value) value.textContent = SUPPORT_QQ ? `QQ ${SUPPORT_QQ}` : "客服 QQ 待公布";
    if (!button) return;
    button.disabled = !SUPPORT_QQ;
    button.textContent = SUPPORT_QQ ? "复制客服 QQ" : "客服 QQ 待公布";
  }

  function setLicenseModalOpen(open) {
    const modal = $("#licenseModal");
    if (!modal) return;
    modal.classList.toggle("is-hidden", !open);
    modal.setAttribute("aria-hidden", String(!open));
    document.body.classList.toggle("license-modal-open", open);
  }

  function openPurchaseGuide() {
    const modal = $("#licenseModal");
    if (!modal) return;
    $("#licenseModalTitle").textContent = "购买 AI Pro 内测永久版";
    $("#licenseModalDescription").textContent = "¥9.9 一次买断，AI 关注整理与收藏整理永久解锁；模型调用继续使用你自己的 API Key。";
    setLicenseModalOpen(true);
    populatePurchaseIdentity();
    updateSupportUi();
  }

  function showUpgrade(feature, reason = "trial-used") {
    const modal = $("#licenseModal");
    if (!modal) return;
    $("#licenseModalTitle").textContent = `解锁${featureName(feature)}`;
    $("#licenseModalDescription").textContent = reason === "account-mismatch"
      ? "当前登录的 B站账号与激活码绑定 UID 不一致。请切回购买时绑定的账号，或使用为当前 UID 签发的激活码。"
      : reason === "account-unavailable"
        ? "暂时无法核对当前 B站账号。请先连接并登录 B站，再继续使用 AI 整理。"
        : "本功能的 50 项试用额度已经用完。内测永久版一次购买，不收订阅费，AI 调用使用你自己的 API Key。";
    setLicenseModalOpen(true);
    populatePurchaseIdentity();
    updateSupportUi();
    $("#licenseModalActivateInput")?.focus();
  }

  async function renderLicenseUi() {
    const current = await status();
    const active = current.entitlement.active;
    const accountMismatch = current.entitlement.accountMismatch;
    const accountUnavailable = current.entitlement.accountUnavailable && current.entitlement.id;
    const hasLicense = Boolean(current.entitlement.id);
    const statusBadge = $("#licenseStatusBadge");
    const title = $("#licenseStatusTitle");
    const detail = $("#licenseStatusDetail");
    const licenseId = $("#licenseIdText");
    if (statusBadge) {
      statusBadge.textContent = active ? "AI Pro · 已激活" : accountMismatch ? "授权账号不匹配" : accountUnavailable ? "等待连接账号" : "免费版";
      statusBadge.classList.toggle("is-pro", active);
    }
    if (title) title.textContent = active ? "内测永久版已解锁" : accountMismatch ? "请切回授权绑定账号" : accountUnavailable ? "连接 B站后自动核验" : "先试用，再决定是否购买";
    if (detail) detail.textContent = active
      ? "AI 关注整理与收藏整理均已解锁。模型调用继续使用你自己的 API Key。"
      : accountMismatch
        ? `激活码绑定 UID ${current.entitlement.biliMid}，当前登录 UID 为 ${current.entitlement.currentMid}。`
        : accountUnavailable
          ? `本授权绑定 UID ${current.entitlement.biliMid}，连接后会自动核验。`
          : `关注整理与收藏整理各有 ${TRIAL_LIMIT} 项试用额度，按成功生成方案的实际数量扣除。`;
    if (licenseId) licenseId.textContent = hasLicense ? current.entitlement.id : "尚未激活";
    const boundMid = $("#licenseBoundMidText");
    if (boundMid) boundMid.textContent = hasLicense ? `UID ${current.entitlement.biliMid}` : "购买时绑定";
    const favoriteTrial = $("#favoriteTrialStatus");
    const followingTrial = $("#followingTrialStatus");
    if (favoriteTrial) favoriteTrial.textContent = active ? "不限次数" : `剩余 ${trialRemaining(current.trials.favorites)} 项`;
    if (followingTrial) followingTrial.textContent = active ? "不限次数" : `剩余 ${trialRemaining(current.trials.following)} 项`;
    $("#licenseActivateWrap")?.classList.toggle("is-hidden", active);
    $("#licenseDeactivateBtn")?.classList.toggle("is-hidden", !hasLicense);
    document.body.dataset.license = active ? "pro" : "free";
    window.dispatchEvent(new CustomEvent("license:status", { detail: current }));
  }

  async function activateFrom(input) {
    const token = input.value.trim();
    if (!token) throw new Error("请粘贴激活码");
    const payload = await activate(token);
    input.value = "";
    await renderLicenseUi();
    return payload;
  }

  function bindUi() {
    $("#licensePurchaseBtn")?.addEventListener("click", openPurchaseGuide);
    $("#licenseSupportBtn")?.addEventListener("click", async () => {
      if (!SUPPORT_QQ) return;
      try {
        await navigator.clipboard.writeText(SUPPORT_QQ);
        showToast(`已复制客服 QQ：${SUPPORT_QQ}`);
      } catch (_error) { showToast("复制失败，请手动记录客服 QQ", true); }
    });
    $("#licenseCopyUidBtn")?.addEventListener("click", async () => {
      const mid = $("#licensePurchaseUid")?.dataset.mid;
      if (!mid) return;
      try {
        await navigator.clipboard.writeText(mid);
        showToast(`已复制购买 UID：${mid}`);
      } catch (_error) { showToast("复制失败，请手动记录 UID", true); }
    });
    $("#licenseActivateBtn")?.addEventListener("click", async () => {
      try {
        const payload = await activateFrom($("#licenseActivateInput"));
        showToast(`激活成功：${payload.id}`);
      } catch (error) { showToast(error.message, true); }
    });
    $("#licenseModalActivateBtn")?.addEventListener("click", async () => {
      try {
        const payload = await activateFrom($("#licenseModalActivateInput"));
        setLicenseModalOpen(false);
        showToast(`激活成功：${payload.id}`);
      } catch (error) { showToast(error.message, true); }
    });
    $("#licenseDeactivateBtn")?.addEventListener("click", async () => {
      if (!confirm("从当前浏览器移除授权？激活码本身不会失效，之后可以重新输入。")) return;
      await deactivate();
      await renderLicenseUi();
      showToast("已从当前浏览器移除授权");
    });
    for (const selector of ["#licenseModalCloseBtn", "#licenseModalLaterBtn"]) {
      $(selector)?.addEventListener("click", () => setLicenseModalOpen(false));
    }
    $("#licenseModal")?.addEventListener("click", (event) => {
      if (event.target !== event.currentTarget) return;
      setLicenseModalOpen(false);
    });
    window.addEventListener("settings:shown", () => renderLicenseUi().catch(() => {}));
    window.addEventListener("license:changed", () => renderLicenseUi().catch(() => {}));
  }

  window.BiliLicense = { verifyToken, entitlement, activate, deactivate, authorize, consumeTrial, status, showUpgrade, openPurchaseGuide, renderLicenseUi, TRIAL_LIMIT };
  bindUi();
  renderLicenseUi().catch((error) => console.error("授权状态初始化失败", error));
})();
