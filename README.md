# B站账号管理工具

一个基于 Chromium Manifest V3 的 B站关系管理扩展，由 ElectroByte 开发。

当前稳定版本为 `0.5.1`，支持关注扫描与筛选、粉丝风险清理、取消关注、移除粉丝、加入黑名单、写后状态回查、本地快照和操作日志。

## 安装

1. 下载最新 Release 并解压。
2. 打开 Edge 的 `edge://extensions` 或 Chrome 的 `chrome://extensions`。
3. 开启开发者模式，选择“加载已解压的扩展程序”。
4. 选择解压后的扩展目录。
5. 登录 B站，点击扩展图标打开管理工具。

详细功能、安全说明和已知限制参见 [`extension/README.md`](extension/README.md)。

## 开发

扩展不需要构建步骤，源码位于 [`extension`](extension) 目录。修改后在浏览器扩展管理页面点击“重新加载”即可。

- 开发计划：[`DEVELOPMENT_PLAN.md`](DEVELOPMENT_PLAN.md)
- 0.5.1 审计报告：[`CODE_AUDIT_0.5.1.md`](CODE_AUDIT_0.5.1.md)

下一个功能版本计划为 `0.6.0`，主要增加收藏夹扫描、分析与整理能力。

## 安全提示

关系操作会真实修改 B站账号状态。建议先扫描、人工复核候选，并用少量账号验证后再执行批量操作。
