(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BiliAiSchema = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const SCHEME_KEYS = ["schemes", "plans", "classification_schemes", "classificationPlans", "方案", "方案列表", "方案建议", "整理方案", "分类方案", "分组方案"];
  const SINGLE_SCHEME_KEYS = ["scheme", "plan"];
  const CATEGORY_KEYS = ["categories", "category_list", "categoryList", "groups", "group_list", "groupList", "folders", "分类", "分类列表", "分组", "分组列表", "收藏夹"];
  const NESTED_KEYS = ["data", "result", "output"];

  function firstValue(source, keys) {
    if (!source || typeof source !== "object") return undefined;
    for (const key of keys) {
      if (source[key] !== undefined && source[key] !== null) return source[key];
    }
    return undefined;
  }

  function collection(value, keyedDescriptions = false) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== "object") return [];
    return Object.entries(value).map(([key, item]) => {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        return firstValue(item, ["name", "title", "名称", "方案名"]) ? item : { name: key, ...item };
      }
      if (typeof item === "string") return keyedDescriptions ? { name: key, description: item } : item;
      return { name: key };
    });
  }

  function hasCategories(value) {
    return Boolean(value && typeof value === "object" && firstValue(value, CATEGORY_KEYS) !== undefined);
  }

  function extractSchemes(payload) {
    const seen = new Set();
    function visit(value, depth) {
      if (depth > 6 || value === null || value === undefined) return [];
      if (Array.isArray(value)) {
        if (!value.length) return [];
        if (value.some(hasCategories)) return value;
        return [{ categories: value }];
      }
      if (typeof value !== "object" || seen.has(value)) return [];
      seen.add(value);

      const schemes = firstValue(value, SCHEME_KEYS);
      if (schemes !== undefined) return collection(schemes);
      const singleScheme = firstValue(value, SINGLE_SCHEME_KEYS);
      if (singleScheme !== undefined) return hasCategories(singleScheme) ? [singleScheme] : collection(singleScheme);
      if (hasCategories(value)) return [value];
      for (const key of NESTED_KEYS) {
        const nested = visit(value[key], depth + 1);
        if (nested.length) return nested;
      }
      if (Object.values(value).some(hasCategories)) return collection(value);
      return [];
    }
    return visit(payload, 0);
  }

  function extractCategories(scheme) {
    if (Array.isArray(scheme)) return scheme;
    return collection(firstValue(scheme, CATEGORY_KEYS), true);
  }

  function normalizeCategorySource(category) {
    if (typeof category === "string" || typeof category === "number") {
      return { name: String(category).trim(), description: "" };
    }
    if (!category || typeof category !== "object") return { name: "", description: "" };
    return {
      ...category,
      name: String(firstValue(category, ["name", "title", "label", "category", "group", "名称", "类别", "分类名", "分组名"]) || "").trim(),
      description: String(firstValue(category, ["description", "desc", "说明", "描述"]) || "").trim()
    };
  }

  function normalizeSchemeSource(scheme, index = 0) {
    const source = scheme && typeof scheme === "object" && !Array.isArray(scheme) ? scheme : {};
    return {
      ...source,
      name: String(firstValue(source, ["name", "title", "名称", "方案名", "方案名称"]) || `方案 ${index + 1}`).trim(),
      description: String(firstValue(source, ["description", "desc", "说明", "描述"]) || "").trim(),
      categories: extractCategories(scheme).map(normalizeCategorySource).filter((category) => category.name)
    };
  }

  return { extractSchemes, extractCategories, normalizeCategorySource, normalizeSchemeSource };
});
