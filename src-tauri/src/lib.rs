mod ai;
mod auth;
mod bili;
mod storage;

use ai::{list_ai_models, request_ai, AiModelsPayload, AiRequestPayload};
use auth::{
    check_cookie_needs_refresh, ensure_buvid, generate_qr, parse_cookie_string, poll_qr,
    AuthCredentials, QrGenerateResult, QrPollResult,
};
use bili::BiliClient;
use serde_json::{json, Value};
use storage::PortableStore;
use tauri::{Manager, State};

struct AppState {
    store: PortableStore,
    bili: BiliClient,
}

#[tauri::command]
fn app_info(state: State<'_, AppState>) -> Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "portable": state.store.is_portable(),
        "dataDir": state.store.data_dir().to_string_lossy()
    })
}

#[tauri::command]
fn storage_get(state: State<'_, AppState>, key: String) -> Value {
    state.store.kv_get(&key)
}

#[tauri::command]
fn storage_set(state: State<'_, AppState>, key: String, value: Value) -> Result<(), String> {
    state.store.kv_set(key, value)
}

#[tauri::command]
fn storage_remove(state: State<'_, AppState>, key: String) -> Result<(), String> {
    state.store.kv_remove(&key)
}

#[tauri::command]
async fn auth_qr_generate(state: State<'_, AppState>) -> Result<QrGenerateResult, String> {
    generate_qr(state.bili.http()).await
}

#[tauri::command]
async fn auth_qr_poll(state: State<'_, AppState>, qrcode_key: String) -> Result<QrPollResult, String> {
    let (res, maybe_creds) = poll_qr(state.bili.http(), &qrcode_key).await?;
    if let Some(creds) = maybe_creds {
        state.store.save_auth(&creds)?;
        state.bili.set_creds(creds);
    }
    Ok(res)
}

#[tauri::command]
async fn auth_import_cookie(state: State<'_, AppState>, cookie: String) -> Result<Value, String> {
    let mut creds = parse_cookie_string(&cookie);
    if !creds.is_logged_in() {
        return Err("Cookie 缺少必要字段（需包含 SESSDATA 和 bili_jct）".into());
    }
    let _ = ensure_buvid(state.bili.http(), &mut creds).await;
    state.bili.set_creds(creds.clone());
    match state.bili.get_session().await {
        Ok(session) => {
            state.store.save_auth(&creds)?;
            Ok(session)
        }
        Err(err) => {
            state.bili.set_creds(AuthCredentials::default());
            Err(format!("Cookie 校验失败：{}", err.message))
        }
    }
}

#[tauri::command]
async fn auth_status(state: State<'_, AppState>) -> Result<Value, String> {
    let mut creds = state.bili.get_creds();
    if !creds.is_logged_in() {
        return Ok(json!({ "loggedIn": false }));
    }
    // 自动补齐 buvid3/buvid4 浏览器指纹，降低 412 / -352 风控概率
    if creds.buvid3.is_empty() || creds.buvid4.is_empty() {
        if ensure_buvid(state.bili.http(), &mut creds).await.is_ok() {
            let _ = state.store.save_auth(&creds);
            state.bili.set_creds(creds.clone());
        }
    }
    match state.bili.get_session().await {
        Ok(session) => {
            let needs_refresh = check_cookie_needs_refresh(state.bili.http(), &creds).await;
            Ok(json!({
                "loggedIn": true,
                "session": session,
                "needsRefresh": needs_refresh
            }))
        }
        Err(err) => Ok(json!({
            "loggedIn": false,
            "error": err.message
        })),
    }
}

#[tauri::command]
fn auth_logout(state: State<'_, AppState>) -> Result<(), String> {
    state.store.clear_auth();
    state.bili.set_creds(AuthCredentials::default());
    Ok(())
}

#[tauri::command]
async fn bili_call(state: State<'_, AppState>, method: String, args: Option<Value>) -> Result<Value, String> {
    let params = args.unwrap_or_else(|| json!({}));
    let response = match state.bili.dispatch(&method, &params).await {
        Ok(data) => json!({ "ok": true, "data": data }),
        Err(err) => json!({
            "ok": false,
            "error": err.message,
            "code": err.code,
            "operation": err.operation
        }),
    };
    Ok(response)
}

#[tauri::command]
async fn ai_request(payload: AiRequestPayload) -> Result<Value, String> {
    request_ai(payload).await
}

#[tauri::command]
async fn ai_list_models(payload: AiModelsPayload) -> Result<Vec<String>, String> {
    list_ai_models(payload).await
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("仅支持打开 http/https 链接".into());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .spawn()
            .map_err(|e| format!("打开链接失败: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("打开链接失败: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("打开链接失败: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "android")]
    {
        let _ = trimmed;
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let store = PortableStore::init(app.handle());
            let saved_creds: AuthCredentials = store.load_auth().unwrap_or_default();
            let bili = BiliClient::new(saved_creds);
            app.manage(AppState { store, bili });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            storage_get,
            storage_set,
            storage_remove,
            auth_qr_generate,
            auth_qr_poll,
            auth_import_cookie,
            auth_status,
            auth_logout,
            bili_call,
            ai_request,
            ai_list_models,
            open_external
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
