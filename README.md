# GStart - 音速启动 (VStart5 复刻版)

使用 Tauri 2 + React + TypeScript + pnpm 构建的桌面快速启动工具，致敬经典的 VStart5。

## 功能特性

- **仿QQ界面** - 经典的OutLook工具条风格侧边栏
- **快捷方式管理** - 支持应用程序、文件夹、网址、文件的快捷启动
- **分组管理** - 可自定义分组，支持拖拽排序
- **全局热键** - 支持设置全局快捷键
- **鼠标中键激活** - 中键点击呼出/隐藏窗口
- **自动隐藏** - 类似QQ的边缘停靠自动隐藏
- **皮肤系统** - 5 套内置皮肤 + 自定义配色，支持皮肤包导入/导出/链接安装
- **计划任务** - 定时/周期/每天/每周/每月/启动时/联网时/指定日期八种触发
- **网址快速登录** - 保存账号密码（DPAPI 加密），一键打开并自动填充/提交
- **快速搜索** - 模糊匹配名称与路径，回车直达
- **批量导入** - 扫描开始菜单、桌面或指定文件夹，一次导入几十上百个快捷方式
- **从音速启动导入** - 直接读取 VStart 5.x 的 `User50` 数据，分组与快捷方式连同启动参数、工作目录一起搬过来
- **插件系统** - 天气预报、日历、收集面板等
- **便携支持** - 绿色软件，支持相对路径，数据全部在程序目录 `data/`
- **自动备份** - 每天首次启动自动快照，保留最近 7 份，可一键回滚
- **多选批量操作** - Ctrl/Shift 多选后批量删除或移动分组
- **分组密码** - 敏感分组可设密码，解锁状态仅在本次会话有效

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

- Node.js >= 18
- pnpm >= 8
- Rust >= 1.70
- Visual Studio Build Tools (Windows)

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
| 安装版 | `src-tauri/target/release/bundle/nsis/GStart_1.4.0_x64-setup.exe` | 常规安装，写开始菜单与卸载项 |
| 便携版 | `release/GStart-1.4.0-x64-portable.zip` | 解压即用，数据留在程序目录 |

便携版打包（不依赖 NSIS，可随时重新生成）：

```bash
mkdir -p release/GStart-1.4.0-portable
cp src-tauri/target/release/gstart.exe release/GStart-1.4.0-portable/
# 附一份 README.txt 说明解压位置、迁移方式与卸载步骤，再压成 zip
```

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

- **v1.4.0** - 老用户数据迁移版本
  - 新增「从音速启动导入」：逆向其 Base62 私有编码（62 项特殊字符表 + 位运算 + GBK 输出），
    直接读取 VStart 5.x 的 `User50` 数据，分组、启动参数、工作目录一次性迁移；
    自动探测安装目录、分组可勾选、失效项默认跳过、内置系统动作单独统计，
    路径变量（安装目录/当年系统盘/用户目录）按当前机器重新映射且盘符可调
  - 导出配置/导入配置改用统一 toast 提示，导出成功时直接给出文件路径
- **v1.3.0** - 对齐 VStart 5.7 的功能补齐版本
  - 新增皮肤包体系：JSON 格式、导入/导出、从链接安装、删除，存放在 `data/skins/`
  - 新增网址快速登录：独立登录窗口 + 注入填充脚本，密码经 Windows DPAPI 加密落库
  - 计划任务新增「联网时」（断网→联网边沿触发）与「指定日期」（支持每年重复）
  - 新增版本更新检查：可配置 manifest 地址，逐段数字比对版本号
  - 重构 HTTP 请求为共享模块，favicon 抓取与皮肤包下载复用同一套 WinHTTP 实现
- **v1.2.0** - 完整性与稳定性加固版本
  - 新增 EXE/文件/文件夹图标提取与缓存，快捷方式可自动显示真实图标
  - 实现真正的窗口透明度（Windows 分层窗口），退出菜单可完整退出进程
  - 计划任务支持每天/每周/每月触发，并按本地时区计算，修正东八区偏差
  - 配置导入改为事务式全量恢复（含标签与配置），失败自动回滚
  - 修复首次启动默认分组不生成、插件禁用后仍可打开、热键冲突无提示等问题
  - 锁定密码改为 SHA-256 存储，收集面板与记事本数据随程序目录持久化
- **v1.1.0** - 功能完善版本
  - 新增插件管理功能，支持启用/禁用内置插件
  - 新增标签管理系统，支持自定义标签和图标
  - 新增鼠标中键/侧键热键支持
  - 完善快捷方式编辑功能（图标、参数、工作目录等）
  - 修复多个Bug，提升稳定性
  - 优化自动隐藏和窗口停靠逻辑
- **v1.0.0** - 初始版本，基础框架搭建完成

## 致谢

本项目致敬经典的 [音速启动 VStart5](https://vstart.jpexe.com/) 软件。

## 许可证

MIT License
