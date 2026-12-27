const test = require("node:test");
const assert = require("node:assert/strict");
const schema = require("../extension/ai-schema.js");

function normalized(payload) {
  return schema.extractSchemes(payload).map(schema.normalizeSchemeSource);
}

test("accepts the documented schemes response", () => {
  const result = normalized({ schemes: [{ name: "常用", categories: [{ name: "音乐" }] }] });
  assert.equal(result[0].name, "常用");
  assert.equal(result[0].categories[0].name, "音乐");
});

test("accepts plans, a root scheme and nested results", () => {
  assert.equal(normalized({ plans: [{ categories: ["科技"] }] })[0].categories[0].name, "科技");
  assert.equal(normalized({ categories: ["生活"] })[0].categories[0].name, "生活");
  assert.equal(normalized({ data: { result: { schemes: [{ categories: ["知识"] }] } } })[0].categories[0].name, "知识");
});

test("accepts Chinese fields, aliases and object maps", () => {
  const result = normalized({ 整理方案: { 精简方案: { 描述: "少量分类", 分组: { 音乐: "音乐内容", 学习: { 说明: "课程" } } } } });
  assert.equal(result[0].name, "精简方案");
  assert.deepEqual(result[0].categories.map((item) => item.name), ["音乐", "学习"]);
  assert.equal(result[0].categories[0].description, "音乐内容");
  assert.equal(result[0].categories[1].description, "课程");
});

test("accepts a singular scheme and a root object map", () => {
  assert.equal(normalized({ scheme: { title: "单方案", groups: ["游戏"] } })[0].name, "单方案");
  const result = normalized({ 粗略: { categories: ["音乐"] }, 细致: { categories: ["演奏", "创作"] } });
  assert.deepEqual(result.map((item) => item.name), ["粗略", "细致"]);
});

test("rejects malformed responses", () => {
  assert.deepEqual(schema.extractSchemes({ message: "done" }), []);
  assert.deepEqual(schema.extractSchemes(null), []);
});
