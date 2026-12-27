use serde::{de::DeserializeOwned, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub struct PortableStore {
    data_dir: PathBuf,
    kv_lock: Mutex<()>,
}

impl PortableStore {
    pub fn init(app: &AppHandle) -> Self {
        let data_dir = resolve_data_dir(app);
        let _ = fs::create_dir_all(&data_dir);
        Self {
            data_dir,
            kv_lock: Mutex::new(()),
        }
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn is_portable(&self) -> bool {
        #[cfg(not(target_os = "android"))]
        {
            if let Ok(exe) = std::env::current_exe() {
                if let Some(parent) = exe.parent() {
                    return self.data_dir == parent.join("data");
                }
            }
        }
        false
    }

    fn kv_path(&self) -> PathBuf {
        self.data_dir.join("kv.json")
    }

    fn auth_path(&self) -> PathBuf {
        self.data_dir.join("auth.json")
    }

    pub fn write_json<T: Serialize>(&self, filename: &str, value: &T) -> Result<(), String> {
        fs::create_dir_all(&self.data_dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
        let path = self.data_dir.join(filename);
        let tmp = self.data_dir.join(format!("{filename}.tmp"));
        let text = serde_json::to_string_pretty(value).map_err(|e| format!("序列化失败: {e}"))?;
        fs::write(&tmp, text).map_err(|e| format!("写入临时文件失败: {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| format!("保存数据文件失败: {e}"))
    }

    pub fn remove_file(&self, filename: &str) {
        let _ = fs::remove_file(self.data_dir.join(filename));
    }

    pub fn load_auth<T: DeserializeOwned>(&self) -> Option<T> {
        let text = fs::read_to_string(self.auth_path()).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save_auth<T: Serialize>(&self, value: &T) -> Result<(), String> {
        self.write_json("auth.json", value)
    }

    pub fn clear_auth(&self) {
        self.remove_file("auth.json");
    }

    fn load_kv_map(&self) -> Map<String, Value> {
        fs::read_to_string(self.kv_path())
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default()
    }

    pub fn kv_get(&self, key: &str) -> Value {
        let _guard = self.kv_lock.lock().unwrap_or_else(|e| e.into_inner());
        let map = self.load_kv_map();
        map.get(key).cloned().unwrap_or(Value::Null)
    }

    pub fn kv_set(&self, key: String, value: Value) -> Result<(), String> {
        let _guard = self.kv_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut map = self.load_kv_map();
        map.insert(key, value);
        self.write_json("kv.json", &Value::Object(map))
    }

    pub fn kv_remove(&self, key: &str) -> Result<(), String> {
        let _guard = self.kv_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut map = self.load_kv_map();
        map.remove(key);
        self.write_json("kv.json", &Value::Object(map))
    }
}

fn resolve_data_dir(app: &AppHandle) -> PathBuf {
    #[cfg(not(target_os = "android"))]
    {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                let candidate = parent.join("data");
                if fs::create_dir_all(&candidate).is_ok() {
                    let probe = candidate.join(".write_probe");
                    if fs::write(&probe, b"ok").is_ok() {
                        let _ = fs::remove_file(&probe);
                        return candidate;
                    }
                }
            }
        }
    }
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("./data"))
}
