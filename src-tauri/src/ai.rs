use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRequestPayload {
    pub provider: String,
    pub model: String,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    pub messages: Vec<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelsPayload {
    pub provider: String,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
}

fn provider_base_url(provider: &str, custom_base: Option<&str>) -> Result<String, String> {
    let base = match provider {
        "openai" => "https://api.openai.com/v1".to_string(),
        "deepseek" => "https://api.deepseek.com".to_string(),
        "zhipu" => "https://open.bigmodel.cn/api/paas/v4".to_string(),
        "moonshot" => "https://api.moonshot.cn/v1".to_string(),
        "qwen" => "https://dashscope.aliyuncs.com/compatible-mode/v1".to_string(),
        "ollama" => "http://localhost:11434/v1".to_string(),
        "custom" => {
            let trimmed = custom_base.unwrap_or("").trim().trim_end_matches('/').to_string();
            if trimmed.is_empty() {
                return Err("请填写自定义 AI 接口地址".into());
            }
            trimmed
        }
        _ => return Err("不支持的 AI 服务提供方".into()),
    };
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err("AI 接口地址必须以 http:// 或 https:// 开头".into());
    }
    Ok(base)
}

pub async fn list_ai_models(payload: AiModelsPayload) -> Result<Vec<String>, String> {
    let base = provider_base_url(&payload.provider, payload.base_url.as_deref())?;
    let key = payload.api_key.unwrap_or_default().trim().to_string();
    if key.is_empty() && payload.provider != "ollama" && payload.provider != "custom" {
        return Err("请先填写 API Key 再获取模型列表".into());
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("初始化请求客户端失败: {e}"))?;

    let mut models: Vec<String> = Vec::new();
    let endpoint = if payload.provider == "ollama" {
        "http://localhost:11434/api/tags".to_string()
    } else {
        format!("{base}/models")
    };

    let mut req = client.get(&endpoint).header("Accept", "application/json");
    if !key.is_empty() {
        req = req.header("Authorization", format!("Bearer {key}"));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("获取模型列表失败: {e}"))?;

    let status = resp.status();
    let body: Option<Value> = resp.json().await.ok();
    if !status.is_success() {
        let detail = body
            .as_ref()
            .and_then(|v| v["error"]["message"].as_str())
            .unwrap_or("");
        return Err(if detail.is_empty() {
            format!("获取模型列表失败：HTTP {}", status.as_u16())
        } else {
            detail.to_string()
        });
    }

    if let Some(json_val) = body {
        // OpenAI compatible: { data: [{ id: "..." }] }
        if let Some(arr) = json_val["data"].as_array() {
            for item in arr {
                if let Some(id) = item["id"].as_str() {
                    if !id.trim().is_empty() {
                        models.push(id.trim().to_string());
                    }
                }
            }
        }
        // Ollama native: { models: [{ name: "..." }] }
        if let Some(arr) = json_val["models"].as_array() {
            for item in arr {
                if let Some(name) = item["name"].as_str().or_else(|| item["model"].as_str()) {
                    if !name.trim().is_empty() {
                        models.push(name.trim().to_string());
                    }
                }
            }
        }
    }

    models.sort();
    models.dedup();
    if models.is_empty() {
        return Err("接口已返回，但未找到可用模型，请手动输入模型名".into());
    }
    Ok(models)
}

pub async fn request_ai(payload: AiRequestPayload) -> Result<Value, String> {
    let endpoint = match payload.provider.as_str() {
        "openai" => "https://api.openai.com/v1/chat/completions".to_string(),
        "deepseek" => "https://api.deepseek.com/chat/completions".to_string(),
        "zhipu" => "https://open.bigmodel.cn/api/paas/v4/chat/completions".to_string(),
        "moonshot" => "https://api.moonshot.cn/v1/chat/completions".to_string(),
        "qwen" => "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions".to_string(),
        "ollama" => "http://localhost:11434/v1/chat/completions".to_string(),
        "custom" => {
            let base = payload.base_url.unwrap_or_default().trim().trim_end_matches('/').to_string();
            if base.is_empty() {
                return Err("请填写自定义 AI 接口地址".into());
            }
            format!("{base}/chat/completions")
        }
        _ => return Err("不支持的 AI 服务提供方".into()),
    };

    if !endpoint.starts_with("http://") && !endpoint.starts_with("https://") {
        return Err("AI 接口地址必须以 http:// 或 https:// 开头".into());
    }

    let key = payload.api_key.unwrap_or_default().trim().to_string();
    if key.is_empty() && payload.provider != "ollama" && payload.provider != "custom" {
        return Err("请先填写 AI API Key".into());
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("初始化 AI 请求客户端失败: {e}"))?;

    let mut req = client.post(&endpoint).header("Content-Type", "application/json");
    if !key.is_empty() {
        req = req.header("Authorization", format!("Bearer {key}"));
    }

    let body = json!({
        "model": payload.model.trim(),
        "messages": payload.messages,
        "temperature": 0.2,
        "response_format": { "type": "json_object" }
    });

    let resp = req
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "AI 分析等待时间过长，请稍后重试".to_string()
            } else {
                format!("AI 请求失败: {e}")
            }
        })?;

    let status = resp.status();
    let json_resp: Option<Value> = resp.json().await.ok();
    if !status.is_success() {
        let detail = json_resp
            .as_ref()
            .and_then(|v| v["error"]["message"].as_str())
            .unwrap_or("");
        return Err(if detail.is_empty() {
            format!("AI 请求失败：HTTP {}", status.as_u16())
        } else {
            detail.to_string()
        });
    }

    let content = json_resp
        .as_ref()
        .and_then(|v| v["choices"][0]["message"]["content"].as_str())
        .ok_or_else(|| "AI 未返回分类结果".to_string())?;

    let trimmed = content
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```JSON")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    serde_json::from_str::<Value>(trimmed).map_err(|_| "AI 返回的 JSON 无法解析".to_string())
}
