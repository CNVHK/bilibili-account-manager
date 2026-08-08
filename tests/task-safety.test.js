const test = require("node:test");
const assert = require("node:assert/strict");
const safety = require("../extension/task-safety.js");

test("recognizes B站 risk-control responses", () => {
  assert.equal(safety.isRiskError({ code: -412, message: "请求被拦截" }), true);
  assert.equal(safety.isRiskError(new Error("HTTP 429")), true);
  assert.equal(safety.isRiskError(new Error("网络断开")), false);
});

test("adaptive pacing stays inside the configured jitter range", () => {
  const low = safety.nextDelay({ profile: "balanced" }, 1, 0);
  const high = safety.nextDelay({ profile: "balanced" }, 1, 1);
  assert.equal(low.delay, 1500);
  assert.equal(high.delay, 2500);
  assert.equal(safety.nextDelay({ profile: "balanced" }, 20, 0.5).rest, 12000);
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
    { status: "failed" },
    { status: "waiting" }
  ]), { total: 4, completed: 2, failed: 1, pending: 1 });
});
