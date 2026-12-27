# B站管理助手

免费开源、免安装的独立 B站账号管理工具（基于 **Tauri v2 + Rust**），支持 **Windows 便携单文件 `.exe`** 与 **Android `.apk`**。

- **100% 免费开源**：无付费墙、无试用额度、无激活码。
- **免安装便携运行**：Windows 下直接双击单个 `.exe` 运行，登录凭据、缓存与回退快照默认保存在同级 `./data/` 目录。
- **开源 B站登录机制**：参考 `bilibili-API-collect` 等开源规范，支持 **B站 App 扫码登录** 与 **Cookie 一键导入**，内置 `buvid3/buvid4` 指纹补齐、WBI 签名与 Cookie 保活检测。

## 核心功能

1. **关注清理**：扫描关注列表，按粉丝数上限、互关状态、关键词与白名单筛选；7 天本地粉丝数缓存 + 单路限速补查；分批安全取关（每批上限 20，写后三次回查）。
2. **粉丝清理**：自动识别高风险营销号/异常账号，支持安全移除粉丝或加入黑名单。
3. **AI 收藏夹与关注分组整理**：自带 API Key（支持 DeepSeek、OpenAI、通义千问、智谱 GLM、Kimi、自定义接口或本机免 Key 的 Ollama），生成 3 套分类方案，人工复核后安全执行，支持失效视频一键清理与历史快照回退。
4. **风控保护**：内置均衡/稳健抖动节奏与周期休息，遇到 `412`/`429`/`-352` 等风控信号自动暂停并进入冷却。

## 本地开发与构建

前置环境：Node.js 20+、Rust（`rustc` / `cargo`）。

```bash
# 安装依赖
npm install

# 运行单元测试与语法检查
npm test
npm run check
npm run test:rust

# 本地启动开发窗口
npm run dev

# 编译 Windows 免安装便携单文件 .exe
npm run build:win
# 产物路径：src-tauri/target/release/bili-manager.exe

# 编译 Android APK（需配置 ANDROID_HOME 与 NDK_HOME）
npx tauri android init
npm run build:apk
```

## 安全提示

关系与收藏操作会真实修改 B站账号状态。本工具所有数据仅保存在本机，不会上传 Cookie 或 API Key 至任何第三方服务器。建议批量操作前先小批量验证。
