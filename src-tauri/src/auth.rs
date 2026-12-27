use qrcode::{render::svg, QrCode};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};
use url::Url;

const PASSPORT_ORIGIN: &str = "https://passport.bilibili.com";
const API_ORIGIN: &str = "https://api.bilibili.com";

const MIXIN_KEY_ENC_TAB: [usize; 64] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AuthCredentials {
    pub sessdata: String,
    pub bili_jct: String,
    pub dede_user_id: String,
    pub dede_user_id_md5: String,
    pub buvid3: String,
    pub buvid4: String,
    pub refresh_token: String,
    pub updated_at: u64,
}

impl AuthCredentials {
    pub fn is_logged_in(&self) -> bool {
        !self.sessdata.trim().is_empty() && !self.bili_jct.trim().is_empty()
    }

    pub fn build_cookie_header(&self) -> String {
        let mut parts = Vec::new();
        if !self.sessdata.is_empty() {
            parts.push(format!("SESSDATA={}", self.sessdata));
        }
        if !self.bili_jct.is_empty() {
            parts.push(format!("bili_jct={}", self.bili_jct));
        }
        if !self.dede_user_id.is_empty() {
            parts.push(format!("DedeUserID={}", self.dede_user_id));
        }
        if !self.dede_user_id_md5.is_empty() {
            parts.push(format!("DedeUserID__ckMd5={}", self.dede_user_id_md5));
        }
        if !self.buvid3.is_empty() {
            parts.push(format!("buvid3={}", self.buvid3));
        }
        if !self.buvid4.is_empty() {
            parts.push(format!("buvid4={}", self.buvid4));
        }
        if self.updated_at > 0 {
            parts.push(format!("b_nut={}", self.updated_at));
        }
        parts.push("CURRENT_FNVAL=4048".to_string());
        parts.join("; ")
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QrGenerateResult {
    pub url: String,
    pub qrcode_key: String,
    pub svg: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QrPollResult {
    pub status: String,
    pub code: i64,
    pub message: String,
}

pub fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn parse_cookie_string(raw: &str) -> AuthCredentials {
    let mut creds = AuthCredentials {
        updated_at: now_unix(),
        ..Default::default()
    };
    let cleaned = raw.trim().strip_prefix("Cookie:").unwrap_or(raw).trim();
    for pair in cleaned.split(';') {
        let Some((k, v)) = pair.trim().split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim().to_string();
        match key {
            "SESSDATA" => creds.sessdata = val,
            "bili_jct" => creds.bili_jct = val,
            "DedeUserID" => creds.dede_user_id = val,
            "DedeUserID__ckMd5" => creds.dede_user_id_md5 = val,
            "buvid3" => creds.buvid3 = val,
            "buvid4" => creds.buvid4 = val,
            _ => {}
        }
    }
    creds
}

pub async fn generate_qr(client: &Client) -> Result<QrGenerateResult, String> {
    let resp = client
        .get(format!("{PASSPORT_ORIGIN}/x/passport-login/web/qrcode/generate"))
        .header("Referer", "https://passport.bilibili.com/login")
        .send()
        .await
        .map_err(|e| format!("请求登录二维码失败: {e}"))?;

    let payload: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析二维码响应失败: {e}"))?;

    if payload.get("code").and_then(Value::as_i64) != Some(0) {
        let msg = payload
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("获取二维码失败");
        return Err(msg.to_string());
    }

    let url = payload["data"]["url"]
        .as_str()
        .ok_or_else(|| "二维码响应缺少 url".to_string())?
        .to_string();
    let qrcode_key = payload["data"]["qrcode_key"]
        .as_str()
        .ok_or_else(|| "二维码响应缺少 qrcode_key".to_string())?
        .to_string();

    let code = QrCode::new(url.as_bytes()).map_err(|e| format!("生成二维码图像失败: {e}"))?;
    let svg_xml = code
        .render::<svg::Color>()
        .min_dimensions(220, 220)
        .quiet_zone(true)
        .dark_color(svg::Color("#0f172a"))
        .light_color(svg::Color("#ffffff"))
        .build();

    Ok(QrGenerateResult {
        url,
        qrcode_key,
        svg: svg_xml,
    })
}

pub async fn poll_qr(
    client: &Client,
    qrcode_key: &str,
) -> Result<(QrPollResult, Option<AuthCredentials>), String> {
    let resp = client
        .get(format!(
            "{PASSPORT_ORIGIN}/x/passport-login/web/qrcode/poll?qrcode_key={}",
            url::form_urlencoded::byte_serialize(qrcode_key.as_bytes()).collect::<String>()
        ))
        .header("Referer", "https://passport.bilibili.com/login")
        .send()
        .await
        .map_err(|e| format!("轮询扫码状态失败: {e}"))?;

    let set_cookies: Vec<String> = resp
        .headers()
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok().map(String::from))
        .collect();

    let payload: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析扫码状态失败: {e}"))?;

    let data = &payload["data"];
    let code = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
    let message = data
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    match code {
        86101 => Ok((
            QrPollResult {
                status: "waiting".into(),
                code,
                message: if message.is_empty() { "等待扫码".into() } else { message },
            },
            None,
        )),
        86090 => Ok((
            QrPollResult {
                status: "scanned".into(),
                code,
                message: if message.is_empty() { "已扫码，请在 B站 App 确认登录".into() } else { message },
            },
            None,
        )),
        86038 => Ok((
            QrPollResult {
                status: "expired".into(),
                code,
                message: "二维码已过期，请刷新二维码".into(),
            },
            None,
        )),
        0 => {
            let mut creds = AuthCredentials {
                refresh_token: data
                    .get("refresh_token")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                updated_at: now_unix(),
                ..Default::default()
            };

            // 1. Parse from Set-Cookie headers
            for header in &set_cookies {
                if let Some(first) = header.split(';').next() {
                    if let Some((k, v)) = first.trim().split_once('=') {
                        match k.trim() {
                            "SESSDATA" => creds.sessdata = v.trim().to_string(),
                            "bili_jct" => creds.bili_jct = v.trim().to_string(),
                            "DedeUserID" => creds.dede_user_id = v.trim().to_string(),
                            "DedeUserID__ckMd5" => creds.dede_user_id_md5 = v.trim().to_string(),
                            "buvid3" => creds.buvid3 = v.trim().to_string(),
                            "buvid4" => creds.buvid4 = v.trim().to_string(),
                            _ => {}
                        }
                    }
                }
            }

            // 2. Fallback: parse from data.url query params (bilibili-API-collect standard)
            if let Some(login_url) = data.get("url").and_then(Value::as_str) {
                if let Ok(parsed) = Url::parse(login_url) {
                    for (k, v) in parsed.query_pairs() {
                        match k.as_ref() {
                            "SESSDATA" if creds.sessdata.is_empty() => creds.sessdata = v.into_owned(),
                            "bili_jct" if creds.bili_jct.is_empty() => creds.bili_jct = v.into_owned(),
                            "DedeUserID" if creds.dede_user_id.is_empty() => creds.dede_user_id = v.into_owned(),
                            "DedeUserID__ckMd5" if creds.dede_user_id_md5.is_empty() => creds.dede_user_id_md5 = v.into_owned(),
                            _ => {}
                        }
                    }
                }
            }

            if !creds.is_logged_in() {
                return Err("扫码已确认，但未能提取到有效登录 Cookie".into());
            }

            let _ = ensure_buvid(client, &mut creds).await;

            Ok((
                QrPollResult {
                    status: "success".into(),
                    code: 0,
                    message: "登录成功".into(),
                },
                Some(creds),
            ))
        }
        _ => Ok((
            QrPollResult {
                status: "error".into(),
                code,
                message: if message.is_empty() { format!("未知扫码状态 {code}") } else { message },
            },
            None,
        )),
    }
}

/// 获取 buvid3 / buvid4（参考 bilibili-API-collect /x/frontend/finger/spi）
pub async fn ensure_buvid(client: &Client, creds: &mut AuthCredentials) -> Result<(), String> {
    if !creds.buvid3.is_empty() && !creds.buvid4.is_empty() {
        return Ok(());
    }
    let resp = client
        .get(format!("{API_ORIGIN}/x/frontend/finger/spi"))
        .header("Cookie", creds.build_cookie_header())
        .send()
        .await
        .map_err(|e| format!("获取 buvid 失败: {e}"))?;
    let payload: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 buvid 响应失败: {e}"))?;
    if payload.get("code").and_then(Value::as_i64) == Some(0) {
        if let Some(b3) = payload["data"]["b_3"].as_str() {
            if !b3.is_empty() {
                creds.buvid3 = b3.to_string();
            }
        }
        if let Some(b4) = payload["data"]["b_4"].as_str() {
            if !b4.is_empty() {
                creds.buvid4 = b4.to_string();
            }
        }
    }
    Ok(())
}

/// 检查 Cookie 是否需要刷新（参考 bilibili-API-collect /x/passport-login/web/cookie/info）
pub async fn check_cookie_needs_refresh(client: &Client, creds: &AuthCredentials) -> bool {
    if !creds.is_logged_in() {
        return false;
    }
    let Ok(resp) = client
        .get(format!(
            "{PASSPORT_ORIGIN}/x/passport-login/web/cookie/info?csrf={}",
            creds.bili_jct
        ))
        .header("Cookie", creds.build_cookie_header())
        .send()
        .await
    else {
        return false;
    };
    resp.json::<Value>()
        .await
        .ok()
        .and_then(|v| v["data"]["refresh"].as_bool())
        .unwrap_or(false)
}

/// 提取 WBI mixin_key（参考 bilibili-API-collect wbi.md）
pub fn extract_wbi_mixin_key(img_url: &str, sub_url: &str) -> Option<String> {
    let img_key = img_url.rsplit('/').next()?.split('.').next()?;
    let sub_key = sub_url.rsplit('/').next()?.split('.').next()?;
    let combined: Vec<char> = format!("{img_key}{sub_key}").chars().collect();
    if combined.len() < 64 {
        return None;
    }
    let key: String = MIXIN_KEY_ENC_TAB
        .iter()
        .take(32)
        .filter_map(|&idx| combined.get(idx))
        .collect();
    Some(key)
}

/// 对查询参数进行 WBI 签名，返回完整 query string
pub fn sign_wbi_params(params: &[(&str, String)], mixin_key: &str, wts: u64) -> String {
    let mut map: BTreeMap<String, String> = BTreeMap::new();
    for (k, v) in params {
        let filtered: String = v
            .chars()
            .filter(|c| !matches!(c, '!' | '\'' | '(' | ')' | '*'))
            .collect();
        map.insert((*k).to_string(), filtered);
    }
    map.insert("wts".to_string(), wts.to_string());

    let query = map
        .iter()
        .map(|(k, v)| {
            let ek: String = url::form_urlencoded::byte_serialize(k.as_bytes()).collect();
            let ev: String = url::form_urlencoded::byte_serialize(v.as_bytes()).collect();
            format!("{ek}={ev}")
        })
        .collect::<Vec<_>>()
        .join("&");

    let digest = md5::compute(format!("{query}{mixin_key}"));
    let w_rid = format!("{digest:x}");
    format!("{query}&w_rid={w_rid}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cookie_string_variants() {
        let c = parse_cookie_string("Cookie: SESSDATA=abc%2C123; bili_jct=xyz789; DedeUserID=515235067; buvid3=B3-TEST");
        assert!(c.is_logged_in());
        assert_eq!(c.sessdata, "abc%2C123");
        assert_eq!(c.bili_jct, "xyz789");
        assert_eq!(c.dede_user_id, "515235067");
        assert_eq!(c.buvid3, "B3-TEST");
    }

    #[test]
    fn computes_standard_wbi_mixin_key_and_signature() {
        let img = "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png";
        let sub = "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png";
        let mixin = extract_wbi_mixin_key(img, sub).expect("valid mixin key");
        assert_eq!(mixin, "ea1db124af3c7062474693fa704f4ff8");

        let signed = sign_wbi_params(&[("foo", "114".into()), ("bar", "514".into())], &mixin, 1702204169);
        assert!(signed.contains("bar=514&foo=114&wts=1702204169&w_rid="));
    }
}
