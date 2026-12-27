(() => {
  "use strict";

  function invoke(cmd, args = {}) {
    const tauri = window.__TAURI__?.core?.invoke;
    if (typeof tauri !== "function") {
      return Promise.reject(new Error("当前环境未连接到 Tauri 运行时"));
    }
    return tauri(cmd, args);
  }

  async function bili(method, args = {}) {
    const res = await invoke("bili_call", { method, args });
    if (!res?.ok) {
      const err = new Error(res?.error || "B站接口请求失败");
      err.code = res?.code ?? null;
      err.operation = res?.operation ?? null;
      throw err;
    }
    return res.data;
  }

  window.BiliBridge = {
    appInfo: () => invoke("app_info"),
    storageGet: async (key, fallback = null) => {
      const value = await invoke("storage_get", { key });
      return value === null || value === undefined ? fallback : value;
    },
    storageSet: (key, value) => invoke("storage_set", { key, value }),
    storageRemove: (key) => invoke("storage_remove", { key }),
    qrGenerate: () => invoke("auth_qr_generate"),
    qrPoll: (qrcodeKey) => invoke("auth_qr_poll", { qrcodeKey }),
    importCookie: (cookie) => invoke("auth_import_cookie", { cookie }),
    authStatus: () => invoke("auth_status"),
    logout: () => invoke("auth_logout"),
    bili,
    aiRequest: (payload) => invoke("ai_request", { payload }),
    aiListModels: (payload) => invoke("ai_list_models", { payload }),
    openExternal: (url) => invoke("open_external", { url })
  };
})();
