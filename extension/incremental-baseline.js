(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BiliIncremental = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const VERSION = 1;
  const TAG_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

  function sortedNumbers(values) {
    return [...new Set((Array.isArray(values) ? values : []).map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
  }

  function sortedStrings(values) {
    return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean))].sort();
  }

  function metadata(video, includeTags = true) {
    const output = {
      title: String(video?.title || ""),
      intro: String(video?.intro || ""),
      partition: String(video?.tname || ""),
      uploaderMid: String(video?.upper?.mid || ""),
      uploaderName: String(video?.upper?.name || ""),
      duration: Number(video?.duration || 0),
      invalid: Boolean(video?.invalid),
      invalidReason: String(video?.invalidReason || ""),
      folderIds: sortedNumbers(video?.originalFolderIds)
    };
    if (includeTags) output.tags = sortedStrings(video?.tags);
    return output;
  }

  function hashText(value) {
    let hash = 2166136261;
    for (const char of String(value)) {
      hash ^= char.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function fingerprintVideo(video, includeTags = true) {
    return hashText(JSON.stringify(metadata(video, includeTags)));
  }

  function baselineKey(uid, scope) {
    const safeUid = String(uid || "").trim();
    const safeScope = String(scope || "all").trim();
    if (!/^\d{1,20}$/.test(safeUid)) throw new Error("增量基线缺少有效账号 UID");
    return `${safeUid}:favorites:${safeScope}`;
  }

  function compare(videos, baseline) {
    const previous = baseline?.items && typeof baseline.items === "object" ? baseline.items : {};
    const currentIds = new Set();
    const counts = { added: 0, changed: 0, reused: 0, removed: 0, invalid: 0 };
    const statuses = new Map();
    for (const video of Array.isArray(videos) ? videos : []) {
      const id = String(video.aid);
      currentIds.add(id);
      let status;
      if (video.invalid) status = "invalid";
      else if (!previous[id]) status = "added";
      else if (previous[id].fingerprint !== fingerprintVideo(video, true)) status = "changed";
      else status = "reused";
      statuses.set(id, status);
      counts[status] += 1;
    }
    const removed = Object.keys(previous).filter((id) => !currentIds.has(id));
    counts.removed = removed.length;
    return { counts, statuses, removed };
  }

  function shouldRefreshTags(video, baseline, now = Date.now()) {
    const item = baseline?.items?.[String(video.aid)];
    if (!item || item.coreFingerprint !== fingerprintVideo(video, false)) return true;
    return now - Number(item.tagsCheckedAt || baseline?.scannedAt || 0) >= TAG_REFRESH_MS;
  }

  function reuseTags(video, baseline) {
    const item = baseline?.items?.[String(video.aid)];
    if (!item || item.coreFingerprint !== fingerprintVideo(video, false)) return false;
    video.tags = sortedStrings(item.tags);
    return true;
  }

  function createBaseline({ uid, scope, videos, assignments, scheme, instruction, provider, model, scannedAt = Date.now(), schemeVersion = 1 }) {
    const items = {};
    for (const video of Array.isArray(videos) ? videos : []) {
      const assignment = assignments instanceof Map ? assignments.get(video.aid) || assignments.get(String(video.aid)) : assignments?.[String(video.aid)];
      items[String(video.aid)] = {
        fingerprint: fingerprintVideo(video, true),
        coreFingerprint: fingerprintVideo(video, false),
        tags: sortedStrings(video.tags),
        tagsCheckedAt: Number(video.tagsCheckedAt || scannedAt),
        category: String(assignment?.category || "待确认"),
        targetFolderId: Number(assignment?.targetFolderId || 0) || null,
        currentFolderIds: sortedNumbers(video.originalFolderIds)
      };
    }
    return { version: VERSION, uid: String(uid), type: "favorites", scope: String(scope), scannedAt, instruction: String(instruction || ""), provider: String(provider || ""), model: String(model || ""), schemeVersion, scheme: scheme || null, items };
  }

  function recoverScanTask(task, now = Date.now()) {
    if (!task || typeof task !== "object") return null;
    const recovered = { ...task, videos: Array.isArray(task.videos) ? task.videos : [], updatedAt: now };
    if (recovered.status === "running") {
      recovered.status = "paused";
      recovered.current = "页面曾被刷新，已在最近检查点暂停";
    }
    return recovered;
  }

  function cloneInvalidCleanup(items) {
    return (Array.isArray(items) ? items : []).map((item) => ({
      aid: Number(item?.aid || 0),
      title: String(item?.title || "已失效视频"),
      originalFolderIds: sortedNumbers(item?.originalFolderIds),
      status: String(item?.status || "waiting"),
      error: String(item?.error || "")
    })).filter((item) => item.aid > 0);
  }

  function recoverInvalidCleanup(snapshot) {
    return cloneInvalidCleanup(snapshot?.invalidCleanup);
  }

  return { VERSION, TAG_REFRESH_MS, metadata, fingerprintVideo, baselineKey, compare, shouldRefreshTags, reuseTags, createBaseline, recoverScanTask, cloneInvalidCleanup, recoverInvalidCleanup };
});
