chrome.action.onClicked.addListener(async () => {
  const dashboardUrl = chrome.runtime.getURL("dashboard.html");
  const existing = await chrome.tabs.query({ url: dashboardUrl });

  if (existing.length > 0 && existing[0].id) {
    await chrome.tabs.update(existing[0].id, { active: true });
    if (existing[0].windowId) {
      await chrome.windows.update(existing[0].windowId, { focused: true });
    }
    return;
  }

  await chrome.tabs.create({ url: dashboardUrl });
});

const CHANNEL = "bili-account-manager";
const API_ORIGIN = "https://api.bilibili.com";
const DASHBOARD_URL = chrome.runtime.getURL("dashboard.html");

class BiliApiError extends Error {
  constructor(message, code = null) {
    super(message);
    this.name = "BiliApiError";
    this.code = code;
  }
}

function requireMid(mid) {
  const value = String(mid ?? "").trim();
  if (!/^[1-9]\d{0,19}$/.test(value)) {
    throw new BiliApiError("账号 UID 无效");
  }
  return value;
}

function requireInteger(value, min, max, label) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new BiliApiError(`${label}参数无效`);
  }
  return parsed;
}

async function requestJson(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(options.timeout || 20000));
  let response;
  try {
    response = await fetch(`${API_ORIGIN}${path}`, {
      credentials: "include",
      cache: "no-store",
      ...options,
      signal: options.signal || controller.signal,
      headers: {
        Accept: "application/json",
        ...(options.headers || {})
      }
    });
  } catch (error) {
    if (error?.name === "AbortError") throw new BiliApiError("B站请求超时，请稍后重试", 408);
    throw error;
  } finally {
    clearTimeout(timer);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch (_error) {
    payload = null;
  }
  if (!response.ok) {
    const detail = payload?.message || payload?.msg || "";
    const message = response.status === 412
      ? "B站风控拒绝了关系写请求（HTTP 412）"
      : `网络请求失败：HTTP ${response.status}${detail ? ` · ${detail}` : ""}`;
    throw new BiliApiError(message, payload?.code ?? response.status);
  }

  if (!payload || typeof payload.code !== "number") {
    throw new BiliApiError("B站接口返回了无法识别的数据");
  }
  if (payload.code !== 0) {
    throw new BiliApiError(payload.message || payload.msg || `接口错误 ${payload.code}`, payload.code);
  }
  return payload.data;
}

function normalizeRelation(item) {
  return {
    mid: String(item.mid ?? ""),
    name: item.uname || "未命名用户",
    face: item.face || "",
    sign: item.sign || "",
    follower: Number.isFinite(Number(item.follower)) ? Number(item.follower) : null,
    following: Number.isFinite(Number(item.following)) ? Number(item.following) : null,
    mtime: Number(item.mtime || 0),
    attribute: Number(item.attribute || 0),
    special: Number(item.special || 0),
    tag: Array.isArray(item.tag) ? item.tag : [],
    officialType: Number(item.official_verify?.type ?? -1),
    officialDesc: item.official_verify?.desc || ""
  };
}

async function getSession() {
  const data = await requestJson("/x/web-interface/nav");
  if (!data?.isLogin || !data?.mid) {
    throw new BiliApiError("尚未登录 B站，请先在当前浏览器登录");
  }
  return {
    isLogin: true,
    mid: String(data.mid),
    name: data.uname || "",
    face: data.face || ""
  };
}

async function getRelationsPage(kind, page, pageSize) {
  if (kind !== "fans" && kind !== "following") {
    throw new BiliApiError("关系列表类型无效");
  }
  const safePage = requireInteger(page, 1, 100000, "页码");
  const safePageSize = requireInteger(pageSize, 1, 50, "分页大小");
  const session = await getSession();
  const endpoint = kind === "fans" ? "/x/relation/followers" : "/x/relation/followings";
  const params = new URLSearchParams({
    vmid: session.mid,
    pn: String(safePage),
    ps: String(safePageSize),
    order: "desc"
  });
  const data = await requestJson(`${endpoint}?${params.toString()}`);
  return {
    total: Number(data?.total || 0),
    list: Array.isArray(data?.list) ? data.list.map(normalizeRelation) : []
  };
}

async function getRelationsBatch(mids) {
  const safeMids = [...new Set((Array.isArray(mids) ? mids : []).map(requireMid))].slice(0, 50);
  if (!safeMids.length) return new Map();
  const params = new URLSearchParams({ fids: safeMids.join(",") });
  const data = await requestJson(`/x/relation/relations?${params.toString()}`);
  return new Map(Object.entries(data || {}).map(([mid, relation]) => [String(mid), relation]));
}

async function getFollowTagPage(tagId, page, pageSize) {
  const safeTagId = requireInteger(tagId, 0, Number.MAX_SAFE_INTEGER, "关注分组 ID");
  const safePage = requireInteger(page, 1, 100000, "页码");
  const safePageSize = requireInteger(pageSize, 1, 50, "分页大小");
  const params = new URLSearchParams({
    tagid: String(safeTagId),
    order_type: "",
    pn: String(safePage),
    ps: String(safePageSize)
  });
  const data = await requestJson(`/x/relation/tag?${params.toString()}`);
  const items = Array.isArray(data) ? data : Array.isArray(data?.list) ? data.list : [];
  const relations = await getRelationsBatch(items.map((item) => item?.mid));
  return {
    total: Number.isFinite(Number(data?.count ?? data?.total)) ? Number(data.count ?? data.total) : null,
    list: items.map((item) => normalizeRelation({ ...item, ...(relations.get(String(item?.mid)) || {}) }))
  };
}

async function getRelationStat(mid) {
  const safeMid = requireMid(mid);
  const params = new URLSearchParams({ vmid: safeMid });
  const data = await requestJson(`/x/relation/stat?${params.toString()}`);
  return {
    mid: safeMid,
    follower: Number(data?.follower || 0),
    following: Number(data?.following || 0)
  };
}

async function getAccountDetail(mid) {
  const safeMid = requireMid(mid);
  const params = new URLSearchParams({ mid: safeMid });
  const data = await requestJson(`/x/web-interface/card?${params.toString()}`);
  const card = data?.card || {};
  const follower = Number.isFinite(Number(data?.follower)) ? Number(data.follower) : null;
  const following = Number.isFinite(Number(card?.attention)) ? Number(card.attention) : null;
  const totalPosts = Number.isFinite(Number(data?.archive_count)) ? Number(data.archive_count) : null;
  let postTimestamps = [];
  let activityKnown = false;

  try {
    const feedParams = new URLSearchParams({ host_mid: safeMid });
    const feed = await requestJson(`/x/polymer/web-dynamic/v1/feed/space?${feedParams.toString()}`);
    const entries = Array.isArray(feed?.items) ? feed.items : [];
    postTimestamps = entries
      .filter((entry) => entry?.modules?.module_dynamic?.major?.archive || entry?.type === "DYNAMIC_TYPE_AV")
      .map((entry) => Number(entry?.modules?.module_author?.pub_ts || 0))
      .filter((value) => value > 0)
      .sort((a, b) => b - a);
    activityKnown = true;
  } catch (_error) {
    activityKnown = false;
  }

  return {
    mid: safeMid,
    follower,
    following,
    totalPosts,
    postTimestamps,
    activityKnown,
    lastPostAt: postTimestamps[0] || null,
    neverPosted: totalPosts === 0 ? true : totalPosts > 0 ? false : activityKnown ? postTimestamps.length === 0 : null,
    isAbnormal: typeof card?.silence === "number" ? card.silence === 1 : null,
    level: Number.isFinite(Number(card?.level_info?.current_level)) ? Number(card.level_info.current_level) : null
  };
}

async function getCsrf() {
  for (const url of ["https://www.bilibili.com/", "https://api.bilibili.com/"]) {
    const cookie = await chrome.cookies.get({ url, name: "bili_jct" });
    if (cookie?.value) return cookie.value;
  }
  return "";
}

async function modifyRelationFromBiliTab(mid, act, csrf) {
  const tabs = await chrome.tabs.query({
    url: ["https://www.bilibili.com/*", "https://space.bilibili.com/*"]
  });
  const tab = tabs.find((item) => item.id && /^https:\/\/space\.bilibili\.com\//.test(item.url || ""))
    || tabs.find((item) => item.id);
  if (!tab?.id) {
    throw new BiliApiError("B站拒绝了后台写请求。请打开任意 B站页面后重试", 412);
  }

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: "MAIN",
    args: [String(mid), String(act), csrf],
    func: async (targetMid, targetAct, csrfToken) => {
      const body = new URLSearchParams({
        fid: targetMid,
        act: targetAct,
        re_src: "11",
        csrf: csrfToken,
        csrf_token: csrfToken
      });
      const response = await fetch("https://api.bilibili.com/x/relation/modify", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest"
        },
        body: body.toString()
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch (_error) {
        payload = null;
      }
      return { httpOk: response.ok, status: response.status, payload };
    }
  });

  const response = result?.result;
  if (!response?.httpOk) {
    throw new BiliApiError(`B站页面写请求失败：HTTP ${response?.status || "未知"}`, response?.status || null);
  }
  if (response.payload?.code !== 0) {
    throw new BiliApiError(
      response.payload?.message || response.payload?.msg || `接口错误 ${response.payload?.code}`,
      response.payload?.code ?? null
    );
  }
}

async function getRelation(mid) {
  const safeMid = requireMid(mid);
  const params = new URLSearchParams({ fid: safeMid });
  const data = await requestJson(`/x/relation?${params.toString()}`);
  const relation = data?.relation || data || {};
  const beRelation = data?.be_relation || {};
  const attribute = Number(relation.attribute ?? data?.attribute ?? 0);
  const beAttribute = Number(beRelation.attribute ?? data?.be_attribute ?? 0);

  return {
    mid: safeMid,
    attribute,
    beAttribute,
    isFollowing: Boolean(attribute & 2),
    isFollower: Boolean(beAttribute & 2),
    isMutual: Boolean(attribute & 2) && Boolean(beAttribute & 2),
    isBlocked: Boolean(attribute & 128) || attribute === 5
  };
}

async function modifyRelation(mid, action) {
  const safeMid = requireMid(mid);
  const actionMap = { unfollow: 2, block: 5, removeFan: 7 };
  const act = actionMap[action];
  if (!act) throw new BiliApiError("不支持的关系操作");

  const csrf = await getCsrf();
  if (!csrf) throw new BiliApiError("无法取得登录凭据，请确认已登录 B站后重试");

  const body = new URLSearchParams({
    fid: safeMid,
    act: String(act),
    re_src: "11",
    csrf,
    csrf_token: csrf
  });

  try {
    await requestJson("/x/relation/modify", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: body.toString()
    });
  } catch (error) {
    if (Math.abs(Number(error?.code)) !== 412 && !/HTTP 412/.test(error?.message || "")) throw error;
    await modifyRelationFromBiliTab(safeMid, act, csrf);
  }
  let lastRelation = null;
  let lastError = null;
  for (const delay of [700, 1200, 2000]) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      lastRelation = await getRelation(safeMid);
      const verified = action === "unfollow"
        ? !lastRelation.isFollowing
        : action === "removeFan"
          ? !lastRelation.isFollower
          : lastRelation.isBlocked;
      if (verified) {
        return {
          mid: safeMid,
          action,
          ok: true,
          apiAccepted: true,
          verified: true,
          relation: lastRelation,
          message: "操作已生效"
        };
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (lastRelation) {
    return {
      mid: safeMid,
      action,
      ok: false,
      apiAccepted: true,
      verified: true,
      relation: lastRelation,
      message: "接口已接受，但三次回查后关系状态仍未变化"
    };
  }

  {
    const error = lastError || new BiliApiError("关系状态回查失败");
    return {
      mid: safeMid,
      action,
      ok: false,
      apiAccepted: true,
      verified: false,
      message: `接口已接受，但验证失败：${error.message}`,
      code: error.code ?? null
    };
  }
}

function normalizeFollowTag(item) {
  return {
    id: Number(item?.tagid ?? 0),
    name: String(item?.name || "未命名分组"),
    count: Number(item?.count || 0),
    tip: String(item?.tip || "")
  };
}

function requireFollowTagId(tagId) {
  return requireInteger(tagId, -10, Number.MAX_SAFE_INTEGER, "关注分组 ID");
}

async function getFollowTags() {
  const data = await requestJson("/x/relation/tags");
  return (Array.isArray(data) ? data : []).map(normalizeFollowTag);
}

async function getFollowTagMembership(mid) {
  const safeMid = requireMid(mid);
  const params = new URLSearchParams({ fid: safeMid });
  const data = await requestJson(`/x/relation/tag/user?${params.toString()}`);
  let ids = [];
  if (Array.isArray(data)) {
    ids = data.map(Number);
  } else if (data && typeof data === "object") {
    ids = Object.keys(data).map(Number);
  }
  const normalized = [...new Set(ids.filter((id) => Number.isInteger(id) && id >= -10))];
  if (!normalized.some((id) => id > 0)) normalized.push(0);
  return normalized;
}

async function createFollowTag(name) {
  const safeName = String(name || "").trim().slice(0, 16);
  if (!safeName) throw new BiliApiError("关注分组名称不能为空");
  const before = await getFollowTags();
  const existing = before.find((tag) => tag.name === safeName);
  if (existing) return existing;
  const data = await favoritePost("/x/relation/tag/create", { tag: safeName });
  const id = Number(data?.tagid || 0);
  const after = await getFollowTags();
  const verified = after.find((tag) => tag.id === id) || after.find((tag) => tag.name === safeName);
  if (!verified) throw new BiliApiError("分组创建接口已接受，但回查未发现新分组");
  return verified;
}

async function setFollowTags(mid, tagIds) {
  const safeMid = requireMid(mid);
  const normalized = [...new Set((Array.isArray(tagIds) ? tagIds : []).map(requireFollowTagId))];
  const requested = normalized.length ? normalized : [0];
  if (!requested.some((id) => id > 0) && !requested.includes(0)) requested.push(0);
  const submitted = requested.includes(-10) ? requested.filter((id) => id !== 0) : requested;
  await favoritePost("/x/relation/tags/addUsers", {
    fids: safeMid,
    tagids: submitted.join(",")
  });

  let memberships = [];
  let lastError = null;
  for (const delay of [700, 1200, 2000]) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      memberships = await getFollowTagMembership(safeMid);
      const actual = new Set(memberships.length ? memberships : [0]);
      const expected = new Set(requested);
      const verified = actual.size === expected.size && [...expected].every((id) => actual.has(id));
      if (verified) return { mid: safeMid, ok: true, verified: true, memberships: [...actual] };
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError && !memberships.length) throw new BiliApiError(`接口已接受，但回查失败：${lastError.message}`, lastError.code);
  return {
    mid: safeMid,
    ok: false,
    verified: true,
    memberships,
    message: "接口已接受，但三次回查后关注分组仍未变化"
  };
}

function requireMediaId(mediaId) {
  return requireInteger(mediaId, 1, Number.MAX_SAFE_INTEGER, "收藏夹 ID");
}

function requireAid(aid) {
  return requireInteger(aid, 1, Number.MAX_SAFE_INTEGER, "视频 AV 号");
}

function normalizeFavoriteFolder(item) {
  return {
    id: Number(item?.id || 0),
    title: item?.title || "未命名收藏夹",
    intro: item?.intro || "",
    privacy: Number(item?.attr || 0) === 1,
    mediaCount: Number(item?.media_count || 0),
    favState: Number(item?.fav_state || 0)
  };
}

function normalizeFavoriteMedia(item, folder) {
  const upper = item?.upper || {};
  const title = item?.title || "未命名视频";
  const attr = Number(item?.attr || 0);
  const invalid = attr === 9 || /^(已失效视频|视频已失效|内容已失效|稿件已失效|已删除视频)$/.test(String(title).trim());
  return {
    aid: Number(item?.id || item?.aid || 0),
    bvid: item?.bvid || "",
    title,
    intro: item?.intro || item?.desc || "",
    cover: item?.cover || item?.pic || "",
    duration: Number(item?.duration || 0),
    type: Number(item?.type || 2),
    attr,
    invalid,
    invalidReason: invalid ? (attr === 9 ? "B站收藏接口标记为已失效" : "B站返回失效标题") : "",
    tname: item?.tname || "",
    upper: { mid: String(upper?.mid || ""), name: upper?.name || "" },
    folderId: Number(folder?.id || 0),
    folderTitle: folder?.title || ""
  };
}

async function getFavoriteFolders(rid = null) {
  const session = await getSession();
  const params = new URLSearchParams({ up_mid: session.mid });
  if (rid) {
    params.set("type", "2");
    params.set("rid", String(requireAid(rid)));
  }
  const data = await requestJson(`/x/v3/fav/folder/created/list-all?${params.toString()}`);
  return Array.isArray(data?.list) ? data.list.map(normalizeFavoriteFolder) : [];
}

async function getFavoriteResources(mediaId, page = 1, pageSize = 20) {
  const id = requireMediaId(mediaId);
  const pn = requireInteger(page, 1, 100000, "页码");
  const ps = requireInteger(pageSize, 1, 40, "分页大小");
  const params = new URLSearchParams({ media_id: String(id), pn: String(pn), ps: String(ps), order: "mtime", type: "0", platform: "web" });
  const data = await requestJson(`/x/v3/fav/resource/list?${params.toString()}`);
  const folder = { id, title: data?.info?.title || "" };
  return {
    hasMore: Boolean(data?.has_more),
    total: Number(data?.info?.media_count || 0),
    list: Array.isArray(data?.medias) ? data.medias.map((item) => normalizeFavoriteMedia(item, folder)).filter((item) => item.aid) : []
  };
}

async function getVideoTags(aid, bvid = "") {
  const params = new URLSearchParams();
  if (bvid && /^BV[0-9A-Za-z]{10}$/.test(bvid)) params.set("bvid", bvid);
  else params.set("aid", String(requireAid(aid)));
  const data = await requestJson(`/x/tag/archive/tags?${params.toString()}`);
  return Array.isArray(data) ? data.map((item) => item?.tag_name).filter(Boolean).slice(0, 20) : [];
}

async function favoritePostFromBiliTab(path, fields) {
  const tabs = await chrome.tabs.query({ url: ["https://www.bilibili.com/*", "https://space.bilibili.com/*"] });
  const tab = tabs.find((item) => item.id && /^https:\/\/space\.bilibili\.com\//.test(item.url || "")) || tabs.find((item) => item.id);
  if (!tab?.id) throw new BiliApiError("B站拒绝了后台写请求。请打开任意 B站页面后重试", 412);
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: "MAIN",
    args: [path, fields],
    func: async (apiPath, bodyFields) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      let response;
      try {
        response = await fetch(`https://api.bilibili.com${apiPath}`, {
          method: "POST",
          credentials: "include",
          signal: controller.signal,
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
          body: new URLSearchParams(bodyFields).toString()
        });
      } catch (error) {
        return { httpOk: false, status: error?.name === "AbortError" ? 408 : 0, payload: null };
      } finally {
        clearTimeout(timer);
      }
      let payload = null;
      try { payload = await response.json(); } catch (_error) { payload = null; }
      return { httpOk: response.ok, status: response.status, payload };
    }
  });
  const response = result?.result;
  if (!response?.httpOk) throw new BiliApiError(`B站页面写请求失败：HTTP ${response?.status || "未知"}`, response?.status || null);
  if (response.payload?.code !== 0) throw new BiliApiError(response.payload?.message || response.payload?.msg || `接口错误 ${response.payload?.code}`, response.payload?.code ?? null);
  return response.payload?.data;
}

async function favoritePost(path, fields) {
  const csrf = await getCsrf();
  if (!csrf) throw new BiliApiError("无法取得登录凭据，请确认已登录 B站后重试");
  const payload = { ...fields, csrf, csrf_token: csrf };
  try {
    return await requestJson(path, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
      body: new URLSearchParams(payload).toString()
    });
  } catch (error) {
    if (Math.abs(Number(error?.code)) !== 412 && !/HTTP 412/.test(error?.message || "")) throw error;
    return favoritePostFromBiliTab(path, payload);
  }
}

async function createFavoriteFolder(title, intro = "") {
  const safeTitle = String(title || "").trim().slice(0, 20);
  if (!safeTitle) throw new BiliApiError("收藏夹名称不能为空");
  const before = await getFavoriteFolders();
  const beforeIds = new Set(before.map((folder) => folder.id));
  const data = await favoritePost("/x/v3/fav/folder/add", { title: safeTitle, intro: String(intro || "").slice(0, 200), privacy: "0", cover: "" });
  const id = Number(data?.id || data?.fid || 0);
  const folders = await getFavoriteFolders();
  const verified = folders.find((folder) => folder.id === id) || folders.find((folder) => folder.title === safeTitle && !beforeIds.has(folder.id));
  if (!verified) throw new BiliApiError("收藏夹创建接口已接受，但回查未发现新收藏夹");
  return verified;
}

async function getFavoriteMemberships(aid) {
  const folders = await getFavoriteFolders(requireAid(aid));
  return folders.filter((folder) => folder.favState > 0).map((folder) => folder.id);
}

async function modifyFavoriteResource(aid, addMediaIds = [], delMediaIds = []) {
  const safeAid = requireAid(aid);
  const normalizeIds = (ids) => [...new Set((Array.isArray(ids) ? ids : []).map(requireMediaId))];
  const addIds = normalizeIds(addMediaIds);
  const delIds = normalizeIds(delMediaIds).filter((id) => !addIds.includes(id));
  if (!addIds.length && !delIds.length) throw new BiliApiError("收藏整理操作为空");
  await favoritePost("/x/v3/fav/resource/deal", {
    rid: String(safeAid),
    type: "2",
    add_media_ids: addIds.join(","),
    del_media_ids: delIds.join(",")
  });
  let memberships = [];
  let lastError = null;
  for (const delay of [700, 1200, 2000]) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      memberships = await getFavoriteMemberships(safeAid);
      const verified = addIds.every((id) => memberships.includes(id)) && delIds.every((id) => !memberships.includes(id));
      if (verified) return { aid: safeAid, ok: true, verified: true, memberships };
    } catch (error) { lastError = error; }
  }
  if (lastError && !memberships.length) throw new BiliApiError(`接口已接受，但回查失败：${lastError.message}`, lastError.code);
  return { aid: safeAid, ok: false, verified: true, memberships, message: "接口已接受，但三次回查后收藏夹成员状态仍未变化" };
}

async function requestAi(provider, model, apiKey, messages) {
  const endpoints = { openai: "https://api.openai.com/v1/chat/completions", deepseek: "https://api.deepseek.com/chat/completions" };
  const endpoint = endpoints[provider];
  if (!endpoint) throw new BiliApiError("不支持的 AI 服务提供方");
  const key = String(apiKey || "").trim();
  if (!key) throw new BiliApiError("请先填写 AI API Key");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: String(model || "").trim(), messages, temperature: 0.2, response_format: { type: "json_object" } })
    });
  } catch (error) {
    if (error?.name === "AbortError") throw new BiliApiError("AI 分析等待时间过长，请稍后重试", 408);
    throw error;
  } finally {
    clearTimeout(timer);
  }
  let payload = null;
  try { payload = await response.json(); } catch (_error) { payload = null; }
  if (!response.ok) throw new BiliApiError(payload?.error?.message || `AI 请求失败：HTTP ${response.status}`, response.status);
  const content = payload?.choices?.[0]?.message?.content;
  if (!content) throw new BiliApiError("AI 未返回分类结果");
  try {
    return JSON.parse(String(content).replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch (_error) {
    throw new BiliApiError("AI 返回的 JSON 无法解析");
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const senderUrl = String(sender.url || "").split(/[?#]/, 1)[0];
  if (sender.id !== chrome.runtime.id || senderUrl !== DASHBOARD_URL || message?.channel !== CHANNEL) return false;

  const handlers = {
    getSession,
    getRelationsPage: () => getRelationsPage(message.kind, message.page, message.pageSize),
    getFollowTagPage: () => getFollowTagPage(message.tagId, message.page, message.pageSize),
    getRelationStat: () => getRelationStat(message.mid),
    getAccountDetail: () => getAccountDetail(message.mid),
    getRelation: () => getRelation(message.mid),
    modifyRelation: () => modifyRelation(message.mid, message.action),
    getFollowTags,
    getFollowTagMembership: () => getFollowTagMembership(message.mid),
    createFollowTag: () => createFollowTag(message.name),
    setFollowTags: () => setFollowTags(message.mid, message.tagIds),
    getFavoriteFolders: () => getFavoriteFolders(message.rid),
    getFavoriteResources: () => getFavoriteResources(message.mediaId, message.page, message.pageSize),
    getVideoTags: () => getVideoTags(message.aid, message.bvid),
    createFavoriteFolder: () => createFavoriteFolder(message.title, message.intro),
    getFavoriteMemberships: () => getFavoriteMemberships(message.aid),
    modifyFavoriteResource: () => modifyFavoriteResource(message.aid, message.addMediaIds, message.delMediaIds),
    requestAi: () => requestAi(message.provider, message.model, message.apiKey, message.messages)
  };
  const handler = handlers[message.type];
  if (!handler) {
    sendResponse({ ok: false, error: "未知请求" });
    return false;
  }

  Promise.resolve()
    .then(handler)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({
      ok: false,
      error: error?.message || "请求失败",
      code: error?.code ?? null
    }));
  return true;
});
