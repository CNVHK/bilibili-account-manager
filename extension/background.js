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
  const response = await fetch(`${API_ORIGIN}${path}`, {
    credentials: "include",
    cache: "no-store",
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers || {})
    }
  });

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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const senderUrl = String(sender.url || "").split(/[?#]/, 1)[0];
  if (sender.id !== chrome.runtime.id || senderUrl !== DASHBOARD_URL || message?.channel !== CHANNEL) return false;

  const handlers = {
    getSession,
    getRelationsPage: () => getRelationsPage(message.kind, message.page, message.pageSize),
    getRelationStat: () => getRelationStat(message.mid),
    getAccountDetail: () => getAccountDetail(message.mid),
    getRelation: () => getRelation(message.mid),
    modifyRelation: () => modifyRelation(message.mid, message.action)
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
