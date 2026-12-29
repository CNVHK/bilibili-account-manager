use crate::auth::{extract_wbi_mixin_key, sign_wbi_params, AuthCredentials};
use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::RwLock;
use std::time::Duration;

const API_ORIGIN: &str = "https://api.bilibili.com";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub message: String,
    pub code: Option<i64>,
    pub operation: Option<String>,
}

impl ApiError {
    pub fn new(message: impl Into<String>, code: Option<i64>) -> Self {
        Self {
            message: message.into(),
            code,
            operation: None,
        }
    }

    pub fn with_op(mut self, op: impl Into<String>) -> Self {
        self.operation = Some(op.into());
        self
    }
}

pub struct BiliClient {
    http: Client,
    creds: RwLock<AuthCredentials>,
    wbi_key: RwLock<Option<String>>,
}

impl BiliClient {
    pub fn new(initial: AuthCredentials) -> Self {
        let http = Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(20))
            .build()
            .expect("failed to build reqwest client");
        Self {
            http,
            creds: RwLock::new(initial),
            wbi_key: RwLock::new(None),
        }
    }

    pub fn http(&self) -> &Client {
        &self.http
    }

    pub fn get_creds(&self) -> AuthCredentials {
        self.creds.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn set_creds(&self, next: AuthCredentials) {
        *self.creds.write().unwrap_or_else(|e| e.into_inner()) = next;
    }

    fn cookie_header(&self) -> String {
        self.get_creds().build_cookie_header()
    }

    fn csrf(&self) -> Result<String, ApiError> {
        let c = self.get_creds().bili_jct;
        if c.is_empty() {
            return Err(ApiError::new("尚未登录 B站，请先扫码或导入 Cookie", None));
        }
        Ok(c)
    }

    fn with_browser_headers(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        req.header("Accept", "application/json, text/plain, */*")
            .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
            .header("Origin", "https://space.bilibili.com")
            .header("Referer", "https://space.bilibili.com/")
            .header("Sec-Fetch-Dest", "empty")
            .header("Sec-Fetch-Mode", "cors")
            .header("Sec-Fetch-Site", "same-site")
            .header("sec-ch-ua", "\"Chromium\";v=\"134\", \"Not:A-Brand\";v=\"24\", \"Google Chrome\";v=\"134\"")
            .header("sec-ch-ua-mobile", "?0")
            .header("sec-ch-ua-platform", "\"Windows\"")
            .header("Cookie", self.cookie_header())
    }

    fn sign_path_if_wbi(&self, endpoint: &str, params: &[(&str, String)]) -> String {
        let key = self.wbi_key.read().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(k) = key {
            let qs = sign_wbi_params(params, &k, crate::auth::now_unix());
            format!("{endpoint}?{qs}")
        } else {
            let qs = params
                .iter()
                .map(|(k, v)| {
                    let ek: String = url::form_urlencoded::byte_serialize(k.as_bytes()).collect();
                    let ev: String = url::form_urlencoded::byte_serialize(v.as_bytes()).collect();
                    format!("{ek}={ev}")
                })
                .collect::<Vec<_>>()
                .join("&");
            format!("{endpoint}?{qs}")
        }
    }

    async fn get_json(&self, path: &str) -> Result<Value, ApiError> {
        let resp = self
            .with_browser_headers(self.http.get(format!("{API_ORIGIN}{path}")))
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    ApiError::new("B站请求超时，请稍后重试", Some(408))
                } else {
                    ApiError::new(format!("网络请求失败: {e}"), None)
                }
            })?;

        parse_bili_response(resp).await
    }

    async fn post_form(&self, path: &str, fields: Vec<(String, String)>) -> Result<Value, ApiError> {
        let csrf = self.csrf()?;
        let mut form = fields;
        form.push(("csrf".into(), csrf.clone()));
        form.push(("csrf_token".into(), csrf));

        let resp = self
            .with_browser_headers(self.http.post(format!("{API_ORIGIN}{path}")))
            .header("X-Requested-With", "XMLHttpRequest")
            .form(&form)
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    ApiError::new("B站请求超时，请稍后重试", Some(408))
                } else {
                    ApiError::new(format!("网络请求失败: {e}"), None)
                }
            })?;

        parse_bili_response(resp).await
    }

    pub async fn get_session(&self) -> Result<Value, ApiError> {
        let data = self.get_json("/x/web-interface/nav").await?;
        let is_login = data.get("isLogin").and_then(Value::as_bool).unwrap_or(false);
        let mid = data.get("mid").and_then(Value::as_u64).unwrap_or(0);
        if !is_login || mid == 0 {
            return Err(ApiError::new("尚未登录 B站，请先扫码或导入 Cookie", Some(-101)));
        }

        // Cache WBI mixin key from nav response
        if let (Some(img), Some(sub)) = (
            data["wbi_img"]["img_url"].as_str(),
            data["wbi_img"]["sub_url"].as_str(),
        ) {
            if let Some(key) = extract_wbi_mixin_key(img, sub) {
                *self.wbi_key.write().unwrap_or_else(|e| e.into_inner()) = Some(key);
            }
        }

        Ok(json!({
            "isLogin": true,
            "mid": mid.to_string(),
            "name": data.get("uname").and_then(Value::as_str).unwrap_or(""),
            "face": data.get("face").and_then(Value::as_str).unwrap_or("")
        }))
    }

    pub async fn dispatch(&self, method: &str, args: &Value) -> Result<Value, ApiError> {
        match method {
            "getSession" => self.get_session().await,
            "getRelationsPage" => {
                let kind = args["kind"].as_str().unwrap_or("");
                let page = require_int(&args["page"], 1, 100000, "页码")?;
                let page_size = require_int(&args["pageSize"], 1, 50, "分页大小")?;
                self.get_relations_page(kind, page, page_size).await
            }
            "getFollowTagPage" => {
                let tag_id = require_int(&args["tagId"], 0, i64::MAX, "关注分组 ID")?;
                let page = require_int(&args["page"], 1, 100000, "页码")?;
                let page_size = require_int(&args["pageSize"], 1, 50, "分页大小")?;
                self.get_follow_tag_page(tag_id, page, page_size).await
            }
            "getRelationStat" => {
                let mid = require_mid(&args["mid"])?;
                self.get_relation_stat(&mid).await
            }
            "getAccountDetail" => {
                let mid = require_mid(&args["mid"])?;
                let need_activity = args.get("needActivity").and_then(Value::as_bool).unwrap_or(true);
                self.get_account_detail(&mid, need_activity).await
            }
            "getRelation" => {
                let mid = require_mid(&args["mid"])?;
                self.get_relation(&mid).await
            }
            "modifyRelation" => {
                let mid = require_mid(&args["mid"])?;
                let action = args["action"].as_str().unwrap_or("");
                self.modify_relation(&mid, action).await
            }
            "getFollowTags" => self.get_follow_tags().await,
            "getFollowTagMembership" => {
                let mid = require_mid(&args["mid"])?;
                Ok(json!(self.get_follow_tag_membership(&mid).await?))
            }
            "createFollowTag" => {
                let name = args["name"].as_str().unwrap_or("");
                self.create_follow_tag(name).await
            }
            "setFollowTags" => {
                let mid = require_mid(&args["mid"])?;
                let ids: Vec<i64> = args["tagIds"]
                    .as_array()
                    .map(|arr| arr.iter().filter_map(Value::as_i64).collect())
                    .unwrap_or_default();
                self.set_follow_tags(&mid, &ids).await
            }
            "getFavoriteFolders" => {
                let rid = args.get("rid").and_then(Value::as_i64);
                self.get_favorite_folders(rid).await
            }
            "getFavoriteResources" => {
                let media_id = require_int(&args["mediaId"], 1, i64::MAX, "收藏夹 ID")?;
                let page = require_int(&args["page"], 1, 100000, "页码")?;
                let page_size = require_int(&args["pageSize"], 1, 40, "分页大小")?;
                self.get_favorite_resources(media_id, page, page_size).await
            }
            "getVideoTags" => {
                let aid = args["aid"].as_i64().unwrap_or(0);
                let bvid = args["bvid"].as_str().unwrap_or("");
                self.get_video_tags(aid, bvid).await
            }
            "createFavoriteFolder" => {
                let title = args["title"].as_str().unwrap_or("");
                let intro = args["intro"].as_str().unwrap_or("");
                self.create_favorite_folder(title, intro).await
            }
            "getFavoriteMemberships" => {
                let aid = require_int(&args["aid"], 1, i64::MAX, "视频 AV 号")?;
                Ok(json!(self.get_favorite_memberships(aid).await?))
            }
            "modifyFavoriteResource" => {
                let aid = require_int(&args["aid"], 1, i64::MAX, "视频 AV 号")?;
                let add_ids: Vec<i64> = args["addMediaIds"]
                    .as_array()
                    .map(|a| a.iter().filter_map(Value::as_i64).collect())
                    .unwrap_or_default();
                let del_ids: Vec<i64> = args["delMediaIds"]
                    .as_array()
                    .map(|a| a.iter().filter_map(Value::as_i64).collect())
                    .unwrap_or_default();
                self.modify_favorite_resource(aid, &add_ids, &del_ids).await
            }
            _ => Err(ApiError::new(format!("未知接口方法: {method}"), None)),
        }
    }

    async fn get_relations_page(&self, kind: &str, page: i64, page_size: i64) -> Result<Value, ApiError> {
        let endpoint = match kind {
            "fans" => "/x/relation/followers",
            "following" => "/x/relation/followings",
            _ => return Err(ApiError::new("关系列表类型无效", None)),
        };
        let session = self.get_session().await?;
        let mid = session["mid"].as_str().unwrap_or("");
        let path = format!("{endpoint}?vmid={mid}&pn={page}&ps={page_size}&order=desc");
        let data = self
            .get_json(&path)
            .await
            .map_err(|e| e.with_op("relations-page"))?;
        let list: Vec<Value> = data["list"]
            .as_array()
            .map(|items| items.iter().map(normalize_relation).collect())
            .unwrap_or_default();
        Ok(json!({
            "total": data["total"].as_i64().unwrap_or(0),
            "list": list
        }))
    }

    async fn get_relations_batch(&self, mids: &[String]) -> Result<HashMap<String, Value>, ApiError> {
        let uniq: Vec<String> = mids
            .iter()
            .filter(|m| !m.is_empty())
            .cloned()
            .collect::<HashSet<_>>()
            .into_iter()
            .take(50)
            .collect();
        if uniq.is_empty() {
            return Ok(HashMap::new());
        }
        let data = self
            .get_json(&format!("/x/relation/relations?fids={}", uniq.join(",")))
            .await?;
        let mut out = HashMap::new();
        if let Some(obj) = data.as_object() {
            for (k, v) in obj {
                out.insert(k.clone(), v.clone());
            }
        }
        Ok(out)
    }

    async fn get_follow_tag_page(&self, tag_id: i64, page: i64, page_size: i64) -> Result<Value, ApiError> {
        let data = self
            .get_json(&format!(
                "/x/relation/tag?tagid={tag_id}&order_type=&pn={page}&ps={page_size}"
            ))
            .await?;
        let items: Vec<Value> = if let Some(arr) = data.as_array() {
            arr.clone()
        } else {
            data["list"].as_array().cloned().unwrap_or_default()
        };
        let mids: Vec<String> = items
            .iter()
            .filter_map(|i| value_to_mid(&i["mid"]))
            .collect();
        let rels = self.get_relations_batch(&mids).await.unwrap_or_default();
        let list: Vec<Value> = items
            .into_iter()
            .map(|mut item| {
                if let Some(mid) = value_to_mid(&item["mid"]) {
                    if let Some(rel) = rels.get(&mid).and_then(Value::as_object) {
                        if let Some(obj) = item.as_object_mut() {
                            for (k, v) in rel {
                                obj.insert(k.clone(), v.clone());
                            }
                        }
                    }
                }
                normalize_relation(&item)
            })
            .collect();
        let total = data.get("count").or_else(|| data.get("total")).and_then(Value::as_i64);
        Ok(json!({ "total": total, "list": list }))
    }

    async fn get_relation_stat(&self, mid: &str) -> Result<Value, ApiError> {
        let path = self.sign_path_if_wbi("/x/relation/stat", &[("vmid", mid.to_string())]);
        let data = self
            .get_json(&path)
            .await
            .map_err(|e| e.with_op("relation-stat"))?;
        Ok(json!({
            "mid": mid,
            "follower": data["follower"].as_i64().unwrap_or(0),
            "following": data["following"].as_i64().unwrap_or(0)
        }))
    }

    async fn get_account_detail(&self, mid: &str, need_activity: bool) -> Result<Value, ApiError> {
        let card_path = self.sign_path_if_wbi("/x/web-interface/card", &[("mid", mid.to_string())]);
        let data = self.get_json(&card_path).await?;
        let card = &data["card"];
        let follower = data.get("follower").and_then(Value::as_i64);
        let following = card.get("attention").and_then(Value::as_i64);
        let mut total_posts = data.get("archive_count").and_then(Value::as_i64);

        let mut post_timestamps: Vec<i64> = Vec::new();
        let mut activity_known = total_posts == Some(0);

        if need_activity && total_posts != Some(0) {
            let arc_path = self.sign_path_if_wbi(
                "/x/space/wbi/arc/search",
                &[
                    ("mid", mid.to_string()),
                    ("pn", "1".to_string()),
                    ("ps", "30".to_string()),
                    ("order", "pubdate".to_string()),
                ],
            );

            match self.get_json(&arc_path).await {
                Ok(arc) => {
                    if let Some(count) = arc["page"]["count"].as_i64() {
                        if total_posts.is_none() || count > 0 {
                            total_posts = Some(count);
                        }
                    }
                    if let Some(vlist) = arc["list"]["vlist"].as_array() {
                        for video in vlist {
                            if let Some(ts) = video["created"].as_i64() {
                                if ts > 0 {
                                    post_timestamps.push(ts);
                                }
                            }
                        }
                        post_timestamps.sort_by(|a, b| b.cmp(a));
                    }
                    activity_known = true;
                }
                Err(err) => {
                    if matches!(err.code, Some(-352 | -412 | 412 | 429)) {
                        return Err(err.with_op("account-activity"));
                    }
                }
            }
        }

        let never_posted = match total_posts {
            Some(0) => Some(true),
            Some(n) if n > 0 => Some(false),
            _ if activity_known => Some(post_timestamps.is_empty()),
            _ => None,
        };

        let is_abnormal = if let Some(silence) = card.get("silence").and_then(Value::as_i64) {
            Some(silence == 1)
        } else if let Some(spacesta) = card.get("spacesta").and_then(Value::as_i64) {
            Some(spacesta == -2)
        } else {
            None
        };

        Ok(json!({
            "mid": mid,
            "follower": follower,
            "following": following,
            "totalPosts": total_posts,
            "postTimestamps": post_timestamps,
            "activityKnown": activity_known,
            "lastPostAt": post_timestamps.first().copied(),
            "neverPosted": never_posted,
            "isAbnormal": is_abnormal,
            "level": card["level_info"]["current_level"].as_i64()
        }))
    }

    async fn get_relation(&self, mid: &str) -> Result<Value, ApiError> {
        let data = self.get_json(&format!("/x/relation?fid={mid}")).await?;
        let relation = if data["relation"].is_object() { &data["relation"] } else { &data };
        let be_relation = &data["be_relation"];
        let attribute = relation["attribute"]
            .as_i64()
            .or_else(|| data["attribute"].as_i64())
            .unwrap_or(0);
        let be_attribute = be_relation["attribute"]
            .as_i64()
            .or_else(|| data["be_attribute"].as_i64())
            .unwrap_or(0);

        let is_following = (attribute & 2) != 0;
        let is_follower = (be_attribute & 2) != 0;
        Ok(json!({
            "mid": mid,
            "attribute": attribute,
            "beAttribute": be_attribute,
            "isFollowing": is_following,
            "isFollower": is_follower,
            "isMutual": is_following && is_follower,
            "isBlocked": (attribute & 128) != 0 || attribute == 5
        }))
    }

    async fn modify_relation(&self, mid: &str, action: &str) -> Result<Value, ApiError> {
        let act = match action {
            "unfollow" => "2",
            "block" => "5",
            "removeFan" => "7",
            _ => return Err(ApiError::new("不支持的关系操作", None)),
        };

        self.post_form(
            "/x/relation/modify",
            vec![
                ("fid".into(), mid.to_string()),
                ("act".into(), act.into()),
                ("re_src".into(), "11".into()),
            ],
        )
        .await?;

        let mut last_rel = None;
        let mut last_err = None;
        for delay_ms in [700u64, 1200, 2000] {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            match self.get_relation(mid).await {
                Ok(rel) => {
                    let verified = match action {
                        "unfollow" => !rel["isFollowing"].as_bool().unwrap_or(true),
                        "removeFan" => !rel["isFollower"].as_bool().unwrap_or(true),
                        _ => rel["isBlocked"].as_bool().unwrap_or(false),
                    };
                    if verified {
                        return Ok(json!({
                            "mid": mid,
                            "action": action,
                            "ok": true,
                            "apiAccepted": true,
                            "verified": true,
                            "relation": rel,
                            "message": "操作已生效"
                        }));
                    }
                    last_rel = Some(rel);
                }
                Err(err) => last_err = Some(err),
            }
        }

        if let Some(rel) = last_rel {
            return Ok(json!({
                "mid": mid,
                "action": action,
                "ok": false,
                "apiAccepted": true,
                "verified": true,
                "relation": rel,
                "message": "接口已接受，但三次回查后关系状态仍未变化"
            }));
        }

        let err = last_err.unwrap_or_else(|| ApiError::new("关系状态回查失败", None));
        Ok(json!({
            "mid": mid,
            "action": action,
            "ok": false,
            "apiAccepted": true,
            "verified": false,
            "message": format!("接口已接受，但验证失败：{}", err.message),
            "code": err.code
        }))
    }

    async fn get_follow_tags(&self) -> Result<Value, ApiError> {
        let data = self.get_json("/x/relation/tags").await?;
        let tags: Vec<Value> = data
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .map(|item| {
                        json!({
                            "id": item["tagid"].as_i64().unwrap_or(0),
                            "name": item["name"].as_str().unwrap_or("未命名分组"),
                            "count": item["count"].as_i64().unwrap_or(0),
                            "tip": item["tip"].as_str().unwrap_or("")
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(json!(tags))
    }

    async fn get_follow_tag_membership(&self, mid: &str) -> Result<Vec<i64>, ApiError> {
        let data = self
            .get_json(&format!("/x/relation/tag/user?fid={mid}"))
            .await?;
        let mut set: HashSet<i64> = HashSet::new();
        if let Some(arr) = data.as_array() {
            for v in arr {
                if let Some(id) = v.as_i64() {
                    if id >= -10 {
                        set.insert(id);
                    }
                }
            }
        } else if let Some(obj) = data.as_object() {
            for k in obj.keys() {
                if let Ok(id) = k.parse::<i64>() {
                    if id >= -10 {
                        set.insert(id);
                    }
                }
            }
        }
        if !set.iter().any(|&id| id > 0) {
            set.insert(0);
        }
        let mut out: Vec<i64> = set.into_iter().collect();
        out.sort();
        Ok(out)
    }

    async fn create_follow_tag(&self, name: &str) -> Result<Value, ApiError> {
        let safe_name: String = name.trim().chars().take(16).collect();
        if safe_name.is_empty() {
            return Err(ApiError::new("关注分组名称不能为空", None));
        }
        let before = self.get_follow_tags().await?;
        if let Some(existing) = before
            .as_array()
            .and_then(|arr| arr.iter().find(|t| t["name"].as_str() == Some(&safe_name)))
        {
            return Ok(existing.clone());
        }
        let data = self
            .post_form("/x/relation/tag/create", vec![("tag".into(), safe_name.clone())])
            .await?;
        let created_id = data["tagid"].as_i64().unwrap_or(0);
        let after = self.get_follow_tags().await?;
        if let Some(verified) = after.as_array().and_then(|arr| {
            arr.iter()
                .find(|t| t["id"].as_i64() == Some(created_id) || t["name"].as_str() == Some(&safe_name))
        }) {
            return Ok(verified.clone());
        }
        Err(ApiError::new("分组创建接口已接受，但回查未发现新分组", None))
    }

    async fn set_follow_tags(&self, mid: &str, tag_ids: &[i64]) -> Result<Value, ApiError> {
        let mut requested: Vec<i64> = tag_ids
            .iter()
            .copied()
            .filter(|&id| id >= -10)
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        if requested.is_empty() {
            requested.push(0);
        }
        if !requested.iter().any(|&id| id > 0) && !requested.contains(&0) {
            requested.push(0);
        }
        let submitted: Vec<String> = if requested.contains(&-10) {
            requested.iter().filter(|&&id| id != 0).map(i64::to_string).collect()
        } else {
            requested.iter().map(i64::to_string).collect()
        };

        self.post_form(
            "/x/relation/tags/addUsers",
            vec![
                ("fids".into(), mid.to_string()),
                ("tagids".into(), submitted.join(",")),
            ],
        )
        .await?;

        let expected: HashSet<i64> = requested.iter().copied().collect();
        let mut memberships = Vec::new();
        let mut last_err = None;
        for delay_ms in [700u64, 1200, 2000] {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            match self.get_follow_tag_membership(mid).await {
                Ok(m) => {
                    let actual: HashSet<i64> = m.iter().copied().collect();
                    if actual == expected {
                        return Ok(json!({
                            "mid": mid,
                            "ok": true,
                            "verified": true,
                            "memberships": m
                        }));
                    }
                    memberships = m;
                }
                Err(err) => last_err = Some(err),
            }
        }
        if let Some(err) = last_err {
            if memberships.is_empty() {
                return Err(ApiError::new(format!("接口已接受，但回查失败：{}", err.message), err.code));
            }
        }
        Ok(json!({
            "mid": mid,
            "ok": false,
            "verified": true,
            "memberships": memberships,
            "message": "接口已接受，但三次回查后关注分组仍未变化"
        }))
    }

    async fn get_favorite_folders(&self, rid: Option<i64>) -> Result<Value, ApiError> {
        let session = self.get_session().await?;
        let mid = session["mid"].as_str().unwrap_or("");
        let path = match rid {
            Some(id) if id > 0 => format!("/x/v3/fav/folder/created/list-all?up_mid={mid}&type=2&rid={id}"),
            _ => format!("/x/v3/fav/folder/created/list-all?up_mid={mid}"),
        };
        let data = self.get_json(&path).await?;
        let folders: Vec<Value> = data["list"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .map(|item| {
                        json!({
                            "id": item["id"].as_i64().unwrap_or(0),
                            "title": item["title"].as_str().unwrap_or("未命名收藏夹"),
                            "intro": item["intro"].as_str().unwrap_or(""),
                            "privacy": item["attr"].as_i64().unwrap_or(0) == 1,
                            "mediaCount": item["media_count"].as_i64().unwrap_or(0),
                            "favState": item["fav_state"].as_i64().unwrap_or(0)
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(json!(folders))
    }

    async fn get_favorite_resources(&self, media_id: i64, page: i64, page_size: i64) -> Result<Value, ApiError> {
        let data = self
            .get_json(&format!(
                "/x/v3/fav/resource/list?media_id={media_id}&pn={page}&ps={page_size}&order=mtime&type=0&platform=web"
            ))
            .await?;
        let folder_title = data["info"]["title"].as_str().unwrap_or("");
        let list: Vec<Value> = data["medias"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| {
                        let aid = item["id"].as_i64().or_else(|| item["aid"].as_i64()).unwrap_or(0);
                        if aid <= 0 {
                            return None;
                        }
                        let title = item["title"].as_str().unwrap_or("未命名视频");
                        let attr = item["attr"].as_i64().unwrap_or(0);
                        let invalid = attr == 9
                            || matches!(
                                title.trim(),
                                "已失效视频" | "视频已失效" | "内容已失效" | "稿件已失效" | "已删除视频"
                            );
                        let upper = &item["upper"];
                        Some(json!({
                            "aid": aid,
                            "bvid": item["bvid"].as_str().unwrap_or(""),
                            "title": title,
                            "intro": item["intro"].as_str().or_else(|| item["desc"].as_str()).unwrap_or(""),
                            "cover": item["cover"].as_str().or_else(|| item["pic"].as_str()).unwrap_or(""),
                            "duration": item["duration"].as_i64().unwrap_or(0),
                            "type": item["type"].as_i64().unwrap_or(2),
                            "attr": attr,
                            "invalid": invalid,
                            "invalidReason": if invalid { if attr == 9 { "B站收藏接口标记为已失效" } else { "B站返回失效标题" } } else { "" },
                            "tname": item["tname"].as_str().unwrap_or(""),
                            "upper": {
                                "mid": value_to_mid(&upper["mid"]).unwrap_or_default(),
                                "name": upper["name"].as_str().unwrap_or("")
                            },
                            "folderId": media_id,
                            "folderTitle": folder_title
                        }))
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(json!({
            "hasMore": data["has_more"].as_bool().unwrap_or(false),
            "total": data["info"]["media_count"].as_i64().unwrap_or(0),
            "list": list
        }))
    }

    async fn get_video_tags(&self, aid: i64, bvid: &str) -> Result<Value, ApiError> {
        let path = if bvid.starts_with("BV") && bvid.len() == 12 {
            format!("/x/tag/archive/tags?bvid={bvid}")
        } else {
            format!("/x/tag/archive/tags?aid={aid}")
        };
        let data = self.get_json(&path).await?;
        let tags: Vec<String> = data
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|i| i["tag_name"].as_str().map(String::from))
                    .take(20)
                    .collect()
            })
            .unwrap_or_default();
        Ok(json!(tags))
    }

    async fn create_favorite_folder(&self, title: &str, intro: &str) -> Result<Value, ApiError> {
        let safe_title: String = title.trim().chars().take(20).collect();
        if safe_title.is_empty() {
            return Err(ApiError::new("收藏夹名称不能为空", None));
        }
        let safe_intro: String = intro.chars().take(200).collect();
        let before = self.get_favorite_folders(None).await?;
        let before_ids: HashSet<i64> = before
            .as_array()
            .map(|arr| arr.iter().filter_map(|f| f["id"].as_i64()).collect())
            .unwrap_or_default();
        let data = self
            .post_form(
                "/x/v3/fav/folder/add",
                vec![
                    ("title".into(), safe_title.clone()),
                    ("intro".into(), safe_intro),
                    ("privacy".into(), "0".into()),
                    ("cover".into(), "".into()),
                ],
            )
            .await?;
        let created_id = data["id"].as_i64().or_else(|| data["fid"].as_i64()).unwrap_or(0);
        let after = self.get_favorite_folders(None).await?;
        if let Some(verified) = after.as_array().and_then(|arr| {
            arr.iter().find(|f| {
                f["id"].as_i64() == Some(created_id)
                    || (f["title"].as_str() == Some(&safe_title)
                        && !before_ids.contains(&f["id"].as_i64().unwrap_or(0)))
            })
        }) {
            return Ok(verified.clone());
        }
        Err(ApiError::new("收藏夹创建接口已接受，但回查未发现新收藏夹", None))
    }

    async fn get_favorite_memberships(&self, aid: i64) -> Result<Vec<i64>, ApiError> {
        let folders = self.get_favorite_folders(Some(aid)).await?;
        Ok(folders
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter(|f| f["favState"].as_i64().unwrap_or(0) > 0)
                    .filter_map(|f| f["id"].as_i64())
                    .collect()
            })
            .unwrap_or_default())
    }

    async fn modify_favorite_resource(&self, aid: i64, add_ids: &[i64], del_ids: &[i64]) -> Result<Value, ApiError> {
        let add_set: HashSet<i64> = add_ids.iter().copied().filter(|&id| id > 0).collect();
        let del_set: HashSet<i64> = del_ids
            .iter()
            .copied()
            .filter(|&id| id > 0 && !add_set.contains(&id))
            .collect();
        if add_set.is_empty() && del_set.is_empty() {
            return Err(ApiError::new("收藏整理操作为空", None));
        }
        let add_str: String = add_set.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let del_str: String = del_set.iter().map(i64::to_string).collect::<Vec<_>>().join(",");

        self.post_form(
            "/x/v3/fav/resource/deal",
            vec![
                ("rid".into(), aid.to_string()),
                ("type".into(), "2".into()),
                ("add_media_ids".into(), add_str),
                ("del_media_ids".into(), del_str),
            ],
        )
        .await?;

        let mut memberships = Vec::new();
        let mut last_err = None;
        for delay_ms in [700u64, 1200, 2000] {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            match self.get_favorite_memberships(aid).await {
                Ok(m) => {
                    let verified = add_set.iter().all(|id| m.contains(id))
                        && del_set.iter().all(|id| !m.contains(id));
                    if verified {
                        return Ok(json!({
                            "aid": aid,
                            "ok": true,
                            "verified": true,
                            "memberships": m
                        }));
                    }
                    memberships = m;
                }
                Err(err) => last_err = Some(err),
            }
        }
        if let Some(err) = last_err {
            if memberships.is_empty() {
                return Err(ApiError::new(format!("接口已接受，但回查失败：{}", err.message), err.code));
            }
        }
        Ok(json!({
            "aid": aid,
            "ok": false,
            "verified": true,
            "memberships": memberships,
            "message": "接口已接受，但三次回查后收藏夹成员状态仍未变化"
        }))
    }
}

async fn parse_bili_response(resp: reqwest::Response) -> Result<Value, ApiError> {
    let status = resp.status();
    let payload: Option<Value> = resp.json().await.ok();

    if !status.is_success() {
        let detail = payload
            .as_ref()
            .and_then(|p| p["message"].as_str().or_else(|| p["msg"].as_str()))
            .unwrap_or("");
        let code = payload
            .as_ref()
            .and_then(|p| p["code"].as_i64())
            .or(Some(status.as_u16() as i64));
        let msg = if status.as_u16() == 412 {
            "B站风控拒绝了请求（HTTP 412），请稍候冷却".to_string()
        } else if detail.is_empty() {
            format!("网络请求失败：HTTP {}", status.as_u16())
        } else {
            format!("网络请求失败：HTTP {} · {detail}", status.as_u16())
        };
        return Err(ApiError::new(msg, code));
    }

    let Some(payload) = payload else {
        return Err(ApiError::new("B站接口返回了无法识别的数据", None));
    };
    let Some(code) = payload.get("code").and_then(Value::as_i64) else {
        return Err(ApiError::new("B站接口返回了无法识别的数据", None));
    };
    if code != 0 {
        let msg = payload["message"]
            .as_str()
            .or_else(|| payload["msg"].as_str())
            .map(String::from)
            .unwrap_or_else(|| format!("接口错误 {code}"));
        return Err(ApiError::new(msg, Some(code)));
    }
    Ok(payload.get("data").cloned().unwrap_or(Value::Null))
}

fn value_to_mid(v: &Value) -> Option<String> {
    if let Some(s) = v.as_str() {
        let t = s.trim();
        if !t.is_empty() {
            return Some(t.to_string());
        }
    }
    v.as_u64().map(|n| n.to_string())
}

fn require_mid(v: &Value) -> Result<String, ApiError> {
    let mid = value_to_mid(v).unwrap_or_default();
    if mid.is_empty() || !mid.chars().all(|c| c.is_ascii_digit()) {
        return Err(ApiError::new("账号 UID 无效", None));
    }
    Ok(mid)
}

fn require_int(v: &Value, min: i64, max: i64, label: &str) -> Result<i64, ApiError> {
    let n = v
        .as_i64()
        .or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok()))
        .ok_or_else(|| ApiError::new(format!("{label}参数无效"), None))?;
    if n < min || n > max {
        return Err(ApiError::new(format!("{label}参数无效"), None));
    }
    Ok(n)
}

fn normalize_relation(item: &Value) -> Value {
    json!({
        "mid": value_to_mid(&item["mid"]).unwrap_or_default(),
        "name": item["uname"].as_str().unwrap_or("未命名用户"),
        "face": item["face"].as_str().unwrap_or(""),
        "sign": item["sign"].as_str().unwrap_or(""),
        "follower": item.get("follower").and_then(Value::as_i64),
        "following": item.get("following").and_then(Value::as_i64),
        "mtime": item["mtime"].as_i64().unwrap_or(0),
        "attribute": item["attribute"].as_i64().unwrap_or(0),
        "special": item["special"].as_i64().unwrap_or(0),
        "tag": item["tag"].as_array().cloned().unwrap_or_default(),
        "officialType": item["official_verify"]["type"].as_i64().unwrap_or(-1),
        "officialDesc": item["official_verify"]["desc"].as_str().unwrap_or("")
    })
}

#[cfg(test)]
mod live_smoke_tests {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn verify_readonly_bili_apis_and_avatar() {
        let path = std::env::var("BILI_TEST_AUTH_PATH").expect("BILI_TEST_AUTH_PATH not set");
        let text = std::fs::read_to_string(&path).expect("read auth.json");
        let creds: AuthCredentials = serde_json::from_str(&text).expect("parse auth.json");
        let client = BiliClient::new(creds);

        let session = client.get_session().await.expect("get_session failed");
        let face = session["face"].as_str().unwrap_or("").replace("http://", "https://");
        assert!(!face.is_empty(), "face URL should not be empty");

        // Verify avatar loads with HTTP 200 when no Referer is sent (matching referrerpolicy="no-referrer")
        let img_resp = reqwest::Client::new()
            .get(&face)
            .send()
            .await
            .expect("avatar request failed");
        assert!(img_resp.status().is_success(), "avatar HTTP status: {}", img_resp.status());

        let following = client.dispatch("getRelationsPage", &json!({"kind": "following", "page": 1, "pageSize": 5})).await.expect("following failed");
        assert!(following["list"].is_array());
        if let Some(list) = following["list"].as_array() {
            for u in list.iter().take(3) {
                let mid = u["mid"].as_str().unwrap_or("");
                let name = u["name"].as_str().unwrap_or("");
                let detail = client.get_account_detail(mid, true).await.expect("get_account_detail failed");
                let total_posts = detail["totalPosts"].as_i64().unwrap_or(0);
                println!(
                    "VERIFIED {name} ({mid}): totalPosts={total_posts}, activityKnown={}, lastPostAt={:?}, timestamps={}, isAbnormal={:?}",
                    detail["activityKnown"],
                    detail["lastPostAt"].as_i64(),
                    detail["postTimestamps"].as_array().map(|a| a.len()).unwrap_or(0),
                    detail["isAbnormal"]
                );
                assert_eq!(detail["activityKnown"].as_bool(), Some(true));
                if total_posts > 0 {
                    assert!(detail["lastPostAt"].as_i64().unwrap_or(0) > 0, "expected valid lastPostAt for {name}");
                    assert!(!detail["postTimestamps"].as_array().unwrap().is_empty(), "expected non-empty postTimestamps for {name}");
                }
            }
        }

        let fans = client.dispatch("getRelationsPage", &json!({"kind": "fans", "page": 1, "pageSize": 5})).await.expect("fans failed");
        assert!(fans["list"].is_array());

        let tags = client.dispatch("getFollowTags", &json!({})).await.expect("follow tags failed");
        assert!(tags.is_array());

        let folders = client.dispatch("getFavoriteFolders", &json!({})).await.expect("fav folders failed");
        assert!(folders.is_array());
        if let Some(first_id) = folders.as_array().and_then(|a| a.first()).and_then(|f| f["id"].as_i64()) {
            let res = client.dispatch("getFavoriteResources", &json!({"mediaId": first_id, "page": 1, "pageSize": 5})).await.expect("fav resources failed");
            assert!(res["list"].is_array());
        }
    }
}
