const test = require("node:test");
const assert = require("node:assert/strict");
const safety = require("../extension/task-safety.js");

test("recognizes B站 risk-control responses", () => {
  assert.equal(safety.isRiskError({ code: -412, message: "请求被拦截" }), true);
  assert.equal(safety.isRiskError(new Error("HTTP 429")), true);
  assert.equal(safety.isRiskError(new Error("网络断开")), false);
});

test("risk pause message distinguishes scan request stages", () => {
  assert.equal(
    safety.riskPauseMessage({ code: -352, operation: "relation-stat" }),
    "B站限制了连续资料读取，扫描已在安全检查点暂停"
  );
  assert.equal(
    safety.riskPauseMessage({ code: -352, operation: "relations-page" }),
    "B站限制了关系列表读取，扫描已在安全检查点暂停"
  );
});

test("adaptive pacing stays inside the configured jitter range", () => {
  const low = safety.nextDelay({ profile: "balanced" }, 1, 0);
  const high = safety.nextDelay({ profile: "balanced" }, 1, 1);
  assert.equal(low.delay, 1500);
  assert.equal(high.delay, 2500);
  assert.equal(safety.nextDelay({ profile: "balanced" }, 20, 0.5).rest, 12000);
});

test("lookup pacing is slower and rests after a bounded batch", () => {
  assert.equal(safety.nextLookupDelay(1, 0).delay, 270);
  assert.equal(safety.nextLookupDelay(1, 1).delay, 630);
  assert.equal(safety.nextLookupDelay(100, 0.5).rest, 12000);
  assert.equal(safety.nextLookupDelay(1, 0.5, 2).requestDelay, 900);
});

test("lookup cache removes expired and oldest excess records", () => {
  const cache = safety.pruneCache({
    fresh: { fetchedAt: 900, follower: 1 },
    newer: { fetchedAt: 950, follower: 2 },
    expired: { fetchedAt: 100, follower: 3 }
  }, 200, 1000, 1);
  assert.deepEqual(cache, { newer: { fetchedAt: 950, follower: 2 } });
});

test("cooldown uses configured duration", () => {
  const cooldown = safety.createCooldown({ profile: "balanced", cooldownMinutes: 30 }, "risk", 1000);
  assert.equal(cooldown.until, 1801000);
  assert.equal(safety.remainingCooldown(cooldown, 601000), 1200000);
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
