const test = require("node:test");
const assert = require("node:assert/strict");
const safety = require("../web/task-safety.js");

test("recognizes B站 risk-control responses", () => {
  assert.equal(safety.isRiskError({ code: -412, message: "请求被拦截" }), true);
  assert.equal(safety.isRiskError(new Error("HTTP 429")), true);
  assert.equal(safety.isRiskError(new Error("网络断开")), false);
});

test("risk pause message distinguishes scan request stages", () => {
  assert.equal(
    safety.riskPauseMessage({ code: -352, operation: "relation-stat" }),
    "B站限制了连续资料读取，已保留当前成果并在断点暂停"
  );
  assert.equal(
    safety.riskPauseMessage({ code: -352, operation: "relations-page" }),
    "B站限制了关系列表读取，已保留当前成果并在断点暂停"
  );
  assert.equal(
    safety.riskPauseMessage({ code: -352, operation: "account-activity" }),
    "B站限制了投稿记录读取，已保留当前成果并在断点暂停"
  );
});

test("adaptive pacing stays inside the configured jitter range", () => {
  const low = safety.nextDelay({ profile: "balanced" }, 1, 0);
  const high = safety.nextDelay({ profile: "balanced" }, 1, 1);
  assert.equal(low.delay, 1350);
  assert.equal(high.delay, 2250);
  assert.equal(safety.nextDelay({ profile: "balanced" }, 20, 0.5).rest, 8000);
  assert.equal(safety.nextDelay({ profile: "fast" }, 1, 0.5).requestDelay, 1200);
});

test("lookup pacing supports fast, balanced, and conservative profiles", () => {
  assert.equal(safety.nextLookupDelay(1, 0, 1, "balanced").delay, 208);
  assert.equal(safety.nextLookupDelay(1, 1, 1, "balanced").delay, 432);
  assert.equal(safety.nextLookupDelay(100, 0.5, 1, "balanced").rest, 5000);
  assert.equal(safety.nextLookupDelay(1, 0.5, 2, "balanced").requestDelay, 640);
  assert.equal(safety.nextLookupDelay(1, 0.5, 1, "fast").requestDelay, 220);
});

test("lookup cache removes expired and oldest excess records", () => {
  const cache = safety.pruneCache({
    fresh: { fetchedAt: 900, follower: 1 },
    newer: { fetchedAt: 950, follower: 2 },
    expired: { fetchedAt: 100, follower: 3 }
  }, 200, 1000, 1);
  assert.deepEqual(cache, { newer: { fetchedAt: 950, follower: 2 } });
});

test("cooldown uses configured duration and supports 0 minutes", () => {
  const cooldown = safety.createCooldown({ profile: "balanced", cooldownMinutes: 5 }, "risk", 1000);
  assert.equal(cooldown.until, 301000);
  assert.equal(safety.remainingCooldown(cooldown, 101000), 200000);

  const zero = safety.createCooldown({ profile: "balanced", cooldownMinutes: 0 }, "risk", 1000);
  assert.equal(safety.remainingCooldown(zero, 1000), 0);
});

test("task summary separates completed, failed and pending items", () => {
  assert.deepEqual(safety.taskSummary([
    { status: "verified" },
    { status: "已验证生效" },
    { status: "deleted" },
    { status: "failed" },
    { status: "waiting" }
  ]), { total: 5, completed: 3, failed: 1, pending: 1 });
});
