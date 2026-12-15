# GStart · 极速启动

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://tauri.app"><img src="https://img.shields.io/badge/Tauri-2.x-24c8db.svg" alt="Tauri 2"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-lightgrey.svg" alt="Windows 10 / 11">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/version-1.4.20-success.svg" alt="v1.4.20"></a>
  <a href="https://gitee.com/okuc/GStart"><img src="https://img.shields.io/badge/Gitee-国内镜像-c71d23.svg" alt="Gitee"></a>
</p>

使用 Tauri 2 + React + TypeScript 构建的桌面快速启动工具，可导入 VStart 5.x（音速启动）的历史数据，方便老用户迁移。

[下载](#下载) · [功能特性](#功能特性) · [开发环境](#开发环境) · [更新日志](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md)

> **声明**：本项目为独立开发的开源软件，与 3LSoft Studio、上海高欣计算机系统有限公司、深圳精灵计算机系统有限公司及「音速启动 / VStart」无任何关联，未使用其程序代码、图标或皮肤资源。文中提及「音速启动 / VStart」仅用于说明数据导入的兼容对象，相关名称与商标归其权利人所有。

## 下载

发布包见 [Releases](https://github.com/okuc/GStart/releases/latest)，国内可用 [Gitee 发行版](https://gitee.com/okuc/GStart/releases)。

| 形式 | 文件 | 适用 |
|------|------|------|
| 安装版 | `GStart_<版本>_x64-setup.exe` | 常规安装，写开始菜单与卸载项 |
| 便携版 | `GStart-<版本>-x64-portable.zip` | 解压即用，数据留在程序目录，适合放 U 盘 |
| 校验 | `SHA256SUMS.txt` | 下载后核对文件完整性 |

安装版与便携版都支持，但便携版**不要解压到 `Program Files` 等只读目录**——程序要在同目录的 `data/` 建库。

### 系统要求

- Windows 10 1809 (x64) 及以上，或 Windows 11
- WebView2 Runtime（Win10/11 一般随 Edge 内置；缺失时安装版会自动安装）
- 约 60 MB 磁盘空间，数据随使用增长

## 功能特性

- **侧边栏工具条** - 经典 Outlook 工具条式的窄边栏布局
- **快捷方式管理** - 支持应用程序、文件夹、网址、文件的快捷启动；工具栏 / 分组 + 号 / 右键菜单均可新建条目，网址支持快速登录
- **分组管理** - 可自定义分组，支持拖拽排序
- **全局热键** - 支持设置全局快捷键
- **鼠标中键激活** - 中键点击呼出/隐藏窗口
- **自动隐藏** - 鼠标移开即贴边收起，移到边缘再弹出
- **皮肤系统** - 5 套内置皮肤 + 自定义配色，支持皮肤包导入/导出/链接安装
- **计划任务** - 定时/周期/每天/每周/每月/启动时/联网时/指定日期八种触发
- **网址快速登录** - 保存账号密码（DPAPI 加密），一键打开并自动填充/提交
- **快速搜索** - 模糊匹配名称与路径，回车直达
- **批量导入** - 扫描开始菜单、桌面或指定文件夹，一次导入几十上百个快捷方式
- **从音速启动导入** - 直接读取 VStart 5.x 的 `User50` 数据，分组与快捷方式连同启动参数、工作目录一起搬过来
- **插件系统** - 天气（多城市+预报）、日历（农历/节气/节假日+任务联动）、Markdown 记事本、收集面板，均可在面板开关
- **便携支持** - 绿色软件，支持相对路径，数据全部在程序目录 `data/`
- **自动备份** - 每天首次启动自动快照，保留最近 7 份，可一键回滚
- **多选批量操作** - Ctrl/Shift 多选后批量删除或移动分组
- **分组密码** - 敏感分组可设密码，解锁状态仅在本次会话有效
- **检查更新** - 直连 GitHub / Gitee 的最新 Release，任一站点可达即可提示新版本

## 技术栈

| 层级 | 技术 |
|------|------|
| 桌面框架 | Tauri 2 |
| 前端 | React 18 + TypeScript |
| 状态管理 | Zustand |
| 样式 | SCSS |
| 数据存储 | SQLite |
| 包管理 | pnpm |
| 构建工具 | Vite |

## 开发环境

### 前置要求

- Node.js >= 20
- pnpm >= 8
- Rust >= 1.77
- Visual Studio Build Tools 2022（勾选「使用 C++ 的桌面开发」）

### 安装依赖

```bash
pnpm install
```

### 开发模式

```bash
pnpm tauri dev
```

### 构建

```bash
pnpm tauri build                    # 安装包（NSIS）
pnpm tauri build --bundles nsis     # 只打 NSIS，跳过需要 WiX 的 MSI
```

### 发行包

本项目是绿色便携软件，因此同时提供两种形式：

| 形式 | 产物 | 适用 |
|------|------|------|
| 安装版 | `src-tauri/target/release/bundle/nsis/GStart_1.4.20_x64-setup.exe` | 常规安装，写开始菜单与卸载项 |
| 便携版 | `release/GStart-1.4.20-x64-portable.zip` | 解压即用，数据留在程序目录 |

便携版打包（不依赖 NSIS，可随时重新生成）：

```bash
mkdir -p release/GStart-1.4.20-portable
cp src-tauri/target/release/GStart.exe release/GStart-1.4.20-portable/
cp packaging/PORTABLE-README.txt release/GStart-1.4.20-portable/README.txt
# 再压成 zip
```

推一个 `v*` 标签（如 `v1.4.20`）会触发 `.github/workflows/release.yml`，
自动完成构建、打包与 Release 发布，无需手工操作。

> 两种形式都用 exe 同目录的 `data/`，不要放到 `Program Files` 等只读目录——
> 程序需要在该目录创建数据库，失败时会弹窗提示并写入 `%TEMP%\gstart-startup-error.log`。

### 测试

```bash
pnpm build              # TypeScript 类型检查 + 前端产物构建
pnpm test               # 前端单元测试（Vitest）
cd src-tauri && cargo test --offline   # 后端单元测试
```

> 后端有 3 个 `ignored` 用例（图标提取、GDI 绘制）需要真实交互式桌面，在无桌面会话中会跳过，属正常现象。

## 项目结构

```
GStart/
├── docs/                    # 文档
│   ├── 01-requirements.md   # 需求文档
│   ├── 02-design.md         # 设计文档
│   ├── 03-plan.md           # 项目计划
│   ├── 04-test.md           # 测试方案
│   ├── 05-gap-plan.md       # 对照 VStart 5.7 的功能补齐清单
│   └── archive/             # 历史材料
├── src/                     # 前端源码
│   ├── components/          # React组件（layout/shortcuts/settings/plugins/common）
│   ├── stores/              # Zustand状态管理
│   ├── lib/                 # 工具函数（密码、对话框总线等）
│   ├── styles/              # SCSS样式
│   └── main.tsx             # 入口文件
├── src-tauri/               # Tauri后端
│   ├── src/
│   │   ├── commands/        # Tauri命令（按领域拆分：shortcuts/skins/login/...）
│   │   ├── db/              # 数据库访问层
│   │   ├── models/          # 数据模型
│   │   ├── scheduler.rs     # 计划任务调度
│   │   ├── crypto.rs        # DPAPI 加解密
│   │   └── input_hook.rs    # 全局鼠标钩子
│   └── Cargo.toml
├── package.json
└── README.md
```

## 版本历史

完整记录见 [CHANGELOG.md](CHANGELOG.md)。

- **v1.4.20** - 检查更新改读 GitHub / Gitee 的最新 Release（GitHub 优先、Gitee 兜底），并修复「打开插件面板再关上后托盘菜单弹不出」的显示/隐藏回环
- **v1.4.19** - 音速启动导入支持 `#ShutDown`、`#LockMe` 等内置系统动作，导入结果会写出被跳过的 `!` 插件名称
- **v1.4.18** - 只写程序名的系统项（`calc.exe`、`devmgmt.msc`）也能按 System32 / PATH / App Paths 还原后取到图标
- **v1.4.17** - 目标已失效的项改用音速启动图标缓存（`VIcon.idx` + `VIcon.VDB`）兜底
- **v1.4.16** - 发布前合规整理：中性表述、新增 `LICENSE` 与 `THIRD-PARTY-NOTICES.md`

## 致谢与兼容说明

本项目的交互设计参考了经典桌面启动工具的使用习惯；其中「从音速启动导入」通过兼容读取 VStart 5.x 的数据文件实现，方便老用户迁移已有的分组与快捷方式。

「音速启动」「VStart」是其权利人的名称/商标，本项目仅在描述兼容性时提及，不表示任何隶属、授权或合作关系。若权利人认为相关表述不妥，请联系调整。

## 参与贡献

欢迎提 Issue 与 PR。开发环境、代码约定与提交规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。

- 主仓库在 GitHub，[Gitee](https://gitee.com/okuc/GStart) 为国内镜像，**同一问题请只在一处提交**
- 安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要开公开 Issue
- 界面问题请附截图，并说明窗口宽度（默认 300px，可拉伸）

## 发布新版本

程序内的「检查更新」读的是发布平台的**最新 Release**，所以发版必须「打标签 + 发布 Release」；只推 tag 而不建 Release 是检测不到的。

版本号三处需保持一致：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`。

GitHub 为主仓库，推 `v*` 标签即由 CI 出包：

```bash
git tag v1.5.0
git push origin v1.5.0
```

`.github/workflows/release.yml` 会打包 NSIS 安装包与便携 zip，附 `SHA256SUMS.txt` 发布到 GitHub Releases。

Gitee 为国内镜像，代码用「从 GitHub 导入」保持同步，Release 在 Gitee 上新建同名标签并粘贴同一份说明；也可以走 API：

```bash
curl -X POST "https://gitee.com/api/v5/repos/okuc/GStart/releases" \
  -d "access_token=$GITEE_TOKEN" \
  -d "tag_name=v1.5.0" -d "name=v1.5.0" -d "body=<与 GitHub 相同的说明>"
```

两边的 Release 说明保持一致即可。客户端先查 GitHub、超时或 4xx 时自动回退 Gitee，因此**任一站点可用就能提示更新**；国内网络下通常是 Gitee 先命中。

## 许可证

本项目自身代码以 MIT 许可证发布，详见 [LICENSE](LICENSE)。

第三方依赖及其许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。本仓库不包含任何第三方软件的程序、图标、皮肤或示例数据。
