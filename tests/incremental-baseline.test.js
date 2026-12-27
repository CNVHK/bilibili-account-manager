const test = require("node:test");
const assert = require("node:assert/strict");
const incremental = require("../extension/incremental-baseline.js");

function video(aid, title, folderIds = [1]) {
  return { aid, title, intro: "intro", tags: ["tag"], tname: "科技", upper: { mid: "9", name: "UP" }, duration: 60, originalFolderIds: folderIds };
}

test("收藏增量对比区分新增、变化、复用、移除和失效", () => {
  const oldVideos = [video(1, "same"), video(2, "old"), video(3, "removed")];
  const baseline = incremental.createBaseline({ uid: "515235067", scope: "all", videos: oldVideos, assignments: new Map(), scheme: null });
  const current = [video(1, "same"), video(2, "changed"), video(4, "new"), { ...video(5, "invalid"), invalid: true }];
  const result = incremental.compare(current, baseline);
  assert.deepEqual(result.counts, { added: 1, changed: 1, reused: 1, removed: 1, invalid: 1 });
  assert.deepEqual(result.removed, ["3"]);
});

test("收藏夹归属变化会改变指纹", () => {
  assert.notEqual(incremental.fingerprintVideo(video(1, "same", [1])), incremental.fingerprintVideo(video(1, "same", [2])));
});

test("稳定项目可以复用标签，过期后要求刷新", () => {
  const original = video(1, "same");
  const baseline = incremental.createBaseline({ uid: "515235067", scope: "all", videos: [original], assignments: new Map(), scheme: null, scannedAt: 1000 });
  const current = { ...video(1, "same"), tags: [] };
  assert.equal(incremental.reuseTags(current, baseline), true);
  assert.deepEqual(current.tags, ["tag"]);
  assert.equal(incremental.shouldRefreshTags(current, baseline, 1000 + incremental.TAG_REFRESH_MS - 1), false);
  assert.equal(incremental.shouldRefreshTags(current, baseline, 1000 + incremental.TAG_REFRESH_MS), true);
});

test("页面刷新后运行中的收藏扫描恢复为暂停并保留游标", () => {
  const task = incremental.recoverScanTask({ status: "running", phase: "resources", nextFolderIndex: 2, nextPage: 4, videos: [video(1, "saved")] }, 5000);
  assert.equal(task.status, "paused");
  assert.equal(task.nextFolderIndex, 2);
  assert.equal(task.nextPage, 4);
  assert.equal(task.videos.length, 1);
  assert.equal(task.updatedAt, 5000);
});

test("失效视频删除进度可从快照恢复且不会共享数组引用", () => {
  const source = [{ aid: 9, title: "已失效视频", originalFolderIds: [3, 1, 3], status: "deleted", error: "" }];
  const recovered = incremental.recoverInvalidCleanup({ invalidCleanup: source });
  assert.deepEqual(recovered, [{ aid: 9, title: "已失效视频", originalFolderIds: [1, 3], status: "deleted", error: "" }]);
  recovered[0].originalFolderIds.push(5);
  assert.deepEqual(source[0].originalFolderIds, [3, 1, 3]);
});
