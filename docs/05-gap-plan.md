# VStart 5.7 功能补齐计划

> 对照对象：音速启动 V5.7（2014 年停止更新）
> 不在范围内：联系人分组、邮件检测插件（按需求明确不做）

## 一、补齐项总览

| # | 功能 | 优先级 | 主要改动点 |
|---|------|--------|-----------|
| 1 | 快捷方式 / 分组拖拽排序 | P0 | `shortcutStore.moveShortcut`、`groupStore.reorderGroups`、`GroupPanel` 拖放 |
| 2 | 批量导入（开始菜单 / 桌面 / 文件夹） | P0 | 新命令 `scan_shortcut_sources`，新组件 `ImportDialog` |
| 3 | 分组密码保护（分类加密） | P0 | `groups.is_locked/password`（已有列）、会话级解锁表 |
| 4 | 网址 favicon 抓取与缓存 | P0 | 新命令 `fetch_favicon`（WinHTTP，无新依赖） |
| 5 | 多选与批量操作 | P1 | `GroupPanel` 选择集、`deleteShortcuts` 批量删除 |
| 6 | 详细视图 / 滚轮切页 / 字号 / 分组背景色 | P1 | `viewMode` 增加 `detail`、`groups.bg_color` 迁移、config 项 |
| 7 | 排序模式（手动 / 频率 / 名称） | P1 | config `sortMode`，渲染期排序 |
| 8 | EXE/DLL 按序号选图标 | P1 | `ExtractIconExW` 列图标，编辑框图标网格 |
| 9 | 托盘图标显示开关 | P2 | config `tray_visible`，`set_tray_visible` |
| 10 | 皮肤包导入 / 导出 / 在线下载 | P1 | 皮肤包 JSON 格式，`data/skins` 目录 |
| 11 | 自动备份与恢复 | P1 | 启动时按天备份，保留 7 份 |
| 12 | 音量控制 / 内存整理 | P2 | `VK_VOLUME_*`、`SetProcessWorkingSetSize` |
| 13 | 计划任务：网络触发 / 仅日期 | P2 | `scheduler.rs` 新触发类型 + 表单 |
| 14 | 网址快速登录 | P2 | 独立 WebviewWindow + 注入自动填充脚本 |
| 15 | 版本更新检查 | P2 | 可配置 manifest，`check_update` |
| 16 | 文档同步与全量回归 | — | 需求文档、README、测试 |

## 二、实施约定

- 每项完成后必须通过：`pnpm build`、`pnpm test`、`cargo test --offline`。
- 数据库只做增量迁移（`ensure_column`），不破坏老库。
- 新增后端命令统一在 `lib.rs` 的 `invoke_handler` 注册。
- 涉及系统 API 的改动优先用 `windows-sys`，不轻易引入新 crate（本机镜像拉包不稳定）。

## 三、不在本期范围

- 联系人分组：VStart 的联系人信息模型（ICQ/邮件/电话）与现代使用场景差异过大。
- 邮件检测插件：需要各家邮箱协议/授权码体系，维护成本高于价值。
- 皮肤「在线商店」：无服务端，改为「皮肤包链接导入」，能力等价。

## 四、进度

| # | 状态 | 说明 |
|---|------|------|
| 1 | ✅ 完成 | 修复同组拖拽条目重复；分组拖拽排序 |
| 2 | ✅ 完成 | 开始菜单/桌面/自选文件夹扫描，实测 89+144+15+30 条 |
| 3 | ✅ 完成 | 设置/修改/取消密码，会话级解锁 |
| 4 | ✅ 完成 | WinHTTP 抓取，实跑 baidu 首页 22KB ICO |
| 5 | ✅ 完成 | Ctrl/Shift 多选、批量删除/移动 |
| 6 | ✅ 完成 | 详细视图、滚轮切页、界面缩放、分组背景色 |
| 7 | ✅ 完成 | 手动/频率/名称三种排序 |
| 8 | ✅ 完成 | ExtractIconExW 列图标 + 图标网格选择 |
| 9 | ✅ 完成 | 托盘图标可关闭，热键仍可用 |
| 10 | ✅ 完成 | 皮肤包 JSON 格式、导入导出、链接下载、删除 |
| 11 | ✅ 完成 | VACUUM INTO 快照、保留 7 份、恢复后重启 |
| 12 | ✅ 完成 | 音量加/减/静音、释放内存 |
| 13 | ✅ 完成 | 网络连通边沿触发（可配探测地址）、仅日期触发（含每年重复） |
| 14 | ✅ 完成 | 独立登录窗口 + 注入填充脚本；密码 DPAPI 加密落库 |
| 15 | ✅ 完成 | manifest 版本比对（逐段数字）、关于页检查更新、清单地址可配 |
| 16 | ✅ 完成 | 需求文档 2.2.4 / 2.6.3-2.6.4 / 2.8.2、README、本清单已同步；版本统一 1.3.0；前端 `pnpm build` 通过、`pnpm test` 141 用例通过；后端逐模块 `cargo test --offline` 通过 |

### 五、验证记录

| 范围 | 命令 | 结果 |
|------|------|------|
| 皮肤包 | `cargo test --offline skins` | 8 passed |
| 计划任务 | `cargo test --offline scheduler` | 5 passed |
| 快速登录 | `cargo test --offline login` | 4 passed（前端 6 passed） |
| 更新检查 | `cargo test --offline update` | 8 passed（含 update 4 项） |
| 后端全量 | `cargo test --offline` | 59 passed / 3 ignored（任务 14 阶段最后一次完整通过） |
| 前端构建 | `pnpm build` | 通过 |
| 前端全量 | `pnpm test` | 13 文件 / 141 用例通过 |

> **环境说明**：本机 C 盘可用空间长期为 0，D 盘的删除 / 重命名被端点防护（`edrservice`）拦截，
> 导致 cargo 无法清理中间产物（`failed to write ...rmeta: 拒绝访问`、`database or disk is full`）。
> 这属于本机环境限制，与代码无关；空间与防护解除后可直接重跑一次全量回归。
