# GStart — 系统设计文档

## 1. 架构概览

```
┌─────────────────────────────────────────────────────────┐
│                    Tauri 2 Application                   │
├─────────────────────────────────────────────────────────┤
│  Frontend (WebView)                                      │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────────────┐ │
│  │  React/Vue   │ │   Skin      │ │    Plugin System    │ │
│  │  UI Layer    │ │   Engine    │ │                     │ │
│  └──────┬──────┘ └──────┬──────┘ └──────────┬──────────┘ │
│         │               │                    │            │
│  ┌──────┴───────────────┴────────────────────┴──────────┐ │
│  │              Tauri IPC Bridge                         │ │
│  └──────────────────────┬───────────────────────────────┘ │
├─────────────────────────┼─────────────────────────────────┤
│  Backend (Rust)         │                                  │
│  ┌──────────────────────┴───────────────────────────────┐ │
│  │              Tauri Core Commands                      │ │
│  └──┬────────┬────────┬────────┬────────┬────────┬──────┘ │
│     │        │        │        │        │        │        │
│  ┌──┴──┐ ┌──┴──┐ ┌───┴───┐ ┌──┴──┐ ┌───┴───┐ ┌──┴────┐  │
│  │Short│ │Hotkey│ │Window │ │Skin │ │Plugin │ │Data   │  │
│  │cut  │ │Mgr   │ │Mgr    │ │Mgr  │ │Mgr    │ │Store  │  │
│  └─────┘ └──────┘ └───────┘ └─────┘ └───────┘ └───────┘  │
│                                                           │
│  ┌─────────────────────────────────────────────────────┐  │
│  │              System Integration Layer                 │  │
│  │  (Global shortcuts, Tray, Window positioning, etc.)  │  │
│  └─────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────┘
```

---

## 2. 技术选型

### 2.1 核心技术栈

| 层级 | 技术 | 说明 |
|------|------|------|
| 桌面框架 | Tauri 2 | Rust后端，WebView前端，体积小、性能好 |
| 包管理 | pnpm | 快速、节省磁盘空间 |
| 前端框架 | React 18 + TypeScript | 组件化开发，类型安全 |
| 状态管理 | Zustand | 轻量级状态管理 |
| UI组件 | 自定义组件 | 窄边栏工具条风格，不依赖 UI 库 |
| 样式 | SCSS + CSS Variables | 支持皮肤主题切换 |
| 数据存储 | SQLite (via rusqlite) | 持久化存储配置和数据 |
| 构建工具 | Vite | 快速开发和构建 |

### 2.2 Rust依赖

```toml
[dependencies]
tauri = { version = "2", features = ["tray-icon", "global-shortcut"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
rusqlite = { version = "0.31", features = ["bundled"] }
tokio = { version = "1", features = ["full"] }
notify-rust = "4"        # 系统通知
open = "5"                # 打开文件/URL
sysinfo = "0.30"          # 系统信息
image = "0.25"            # 图标处理
```

### 2.3 前端依赖

```json
{
  "dependencies": {
    "react": "^18.3",
    "react-dom": "^18.3",
    "@tauri-apps/api": "^2.0",
    "zustand": "^4.5",
    "sass": "^1.77"
  },
  "devDependencies": {
    "@tauri-apps/cli": "^2.0",
    "vite": "^5.4",
    "typescript": "^5.5",
    "@types/react": "^18.3"
  }
}
```

---

## 3. 模块设计

### 3.1 窗口管理模块 (Window Manager)

#### 职责
- 主窗口的创建、显示、隐藏
- 窗口停靠和自动隐藏
- 窗口位置和大小管理
- 多显示器支持

#### 设计
```rust
pub struct WindowManager {
    main_window: Option<Window>,
    dock_position: DockPosition,
    auto_hide: bool,
    opacity: f64,
    always_on_top: bool,
}

pub enum DockPosition {
    Top,
    Bottom,
    Left,
    Right,
}

impl WindowManager {
    pub fn dock_to_edge(&mut self, position: DockPosition) -> Result<()>;
    pub fn toggle_visibility(&mut self) -> Result<()>;
    pub fn set_opacity(&mut self, opacity: f64) -> Result<()>;
    pub fn save_position(&self) -> Result<()>;
    pub fn restore_position(&mut self) -> Result<()>;
    pub fn handle_resolution_change(&mut self) -> Result<()>;
}
```

#### 自动隐藏机制
1. 窗口停靠在屏幕边缘
2. 失去焦点后延迟隐藏（可配置延迟时间）
3. 鼠标移至边缘触发区域时显示
4. 隐藏时窗口移到屏幕外，不占用空间
5. 任何弹层（`*overlay`、右键菜单、二级菜单、锁屏）存在时不自动隐藏——
   白名单曾按类名逐条枚举，插件面板/天气/日历/收集面板/记事本/导入/备份都漏了，
   届时鼠标一移出窗口窗口就滑走，用户会以为「点托盘没反应」

#### 实际实现：`window_ctl` 与事件环路
显示/隐藏统一走 `src-tauri/src/window_ctl.rs`（`ShowWindow` + `SetForegroundWindow`），
而不是前端 `getCurrentWindow().show()`：后者在 `alwaysOnTop + skipTaskbar + decorations:false`
的窗口上有时只标记可见、不激活，关闭失败时也不给任何反馈。

**1.4.15 的环路事故（1.4.20 修复）**：`show()` 无条件 `emit("show-window")`，
前端监听里又 `invoke("show_main_window")`，形成 `show → emit → showWindow → invoke show`
闭环。日志实测 60fps（每分钟恰好 3600 条）、单项 20 万次，直接后果：

| 症状 | 机制 |
|---|---|
| 托盘菜单弹不出来 | 菜单刚弹出就被循环里的 `SetForegroundWindow` 夺焦，立刻关闭 |
| 点 X 关不掉 | `hide` 后 16ms 就被循环里的 `show` 拉回来 |
| 整体像死机 | 主线程被 2 次 IPC + `ShowWindow` + 抢焦点 + 写日志占满 |

现在三道闸：

1. **只在状态变化时广播**：`was_visible` 用 Win32 `IsWindowVisible` 取（Tauri 的
   `is_visible()` 是缓存，绕过它 `ShowWindow` 后会对不上），仅「隐藏→可见」时 emit；
2. **已可见不再抢焦点**：托盘右键菜单正弹着时抢焦点等于把它顶掉；
3. **回环刹车**：1 秒内 `show()` 超过 20 次判为异常，只保留 `ShowWindow`，
   不抢焦点、不广播、不逐条写日志（进入静默时留一条 `show.throttled`）。

前端同侧：`listen("show-window")` 只做「内容瞬间挪回原位」（`snapContentIn`），
**不再回调** `showWindow()`；`__tests__/MainWindowShowLoop.test.tsx` 守住这条线。
日志文件另有 2 MB 上限，超出即清空，避免回环把磁盘写满。

---

### 3.2 快捷方式管理模块 (Shortcut Manager)

#### 数据模型
```rust
#[derive(Serialize, Deserialize, Clone)]
pub struct Shortcut {
    pub id: String,              // UUID
    pub name: String,            // 显示名称
    pub target: String,          // 目标路径/URL
    pub icon_path: Option<String>, // 自定义图标路径
    pub icon_cache: Option<String>, // 缓存的图标路径
    pub args: Option<String>,    // 启动参数
    pub work_dir: Option<String>, // 工作目录
    pub run_type: RunType,       // 运行方式
    pub shortcut_type: ShortcutType,
    pub group_id: String,        // 所属分组ID
    pub sort_order: i32,         // 排序序号
    pub use_count: u32,          // 使用次数
    pub last_used: Option<i64>,  // 最后使用时间
    pub created_at: i64,         // 创建时间
    pub hotkey: Option<String>,  // 绑定的热键
    pub note: Option<String>,    // 备注
}

pub enum ShortcutType {
    Application,
    Folder,
    Url,
    File,
}

pub enum RunType {
    Normal,
    Maximized,
    Minimized,
    Admin,
}
```

#### 职责
- 快捷方式的CRUD操作
- 图标提取和缓存
- 拖拽排序
- 频率统计
- 启动程序/打开URL

#### 图标缓存策略
1. 首次加载时提取EXE图标，保存到缓存目录
2. 使用文件哈希作为缓存键
3. 缓存图标转为WebP格式，减少磁盘占用
4. 定期清理未使用的缓存

---

### 3.3 分组管理模块 (Group Manager)

#### 数据模型
```rust
#[derive(Serialize, Deserialize, Clone)]
pub struct Group {
    pub id: String,              // UUID
    pub name: String,            // 分组名称
    pub group_type: GroupType,   // 分组类型
    pub icon: Option<String>,    // 分组图标
    pub sort_order: i32,         // 排序序号
    pub is_expanded: bool,       // 是否展开
    pub is_locked: bool,         // 是否锁定
    pub password: Option<String>, // 密码保护
    pub created_at: i64,
}

pub enum GroupType {
    Application,
    Folder,
    Url,
    Contact,
}
```

---

### 3.4 热键管理模块 (Hotkey Manager)

#### 数据模型
```rust
#[derive(Serialize, Deserialize, Clone)]
pub struct Hotkey {
    pub id: String,
    pub name: String,
    pub key_combination: String,  // 如 "Ctrl+Alt+Z"
    pub action: HotkeyAction,
    pub enabled: bool,
}

pub enum HotkeyAction {
    ActivateWindow,              // 激活/隐藏主窗口
    LaunchShortcut(String),      // 启动指定快捷方式 (shortcut_id)
    SystemAction(SystemAction),  // 系统功能
}

pub enum SystemAction {
    LockWorkstation,
    Shutdown,
    Restart,
    Sleep,
    Hibernate,
    LogOff,
    EmptyRecycleBin,
    VolumeUp,
    VolumeDown,
    VolumeMute,
    Screenshot,
}
```

#### 实现
- 使用Tauri的 `global-shortcut` 插件注册全局热键
- 热键配置持久化到数据库
- 运行时动态注册/注销热键
- 热键冲突检测

---

### 3.5 皮肤引擎 (Skin Engine)

#### 皮肤配置格式
```json
{
  "name": "经典蓝",
  "version": "1.0",
  "author": "VStart",
  "preview": "preview.png",
  "colors": {
    "primary": "#1a73e8",
    "background": "#ffffff",
    "sidebar_bg": "#f5f5f5",
    "text": "#333333",
    "text_secondary": "#666666",
    "border": "#e0e0e0",
    "hover": "#e8f0fe",
    "active": "#1a73e8"
  },
  "background": {
    "image": "bg.png",
    "mode": "stretch",
    "opacity": 1.0
  },
  "sidebar": {
    "width": 200,
    "background": "sidebar_bg.png",
    "item_height": 32
  },
  "titlebar": {
    "height": 30,
    "background": "titlebar_bg.png"
  },
  "fonts": {
    "family": "Microsoft YaHei",
    "size": 12,
    "color": "#333333"
  },
  "borders": {
    "radius": 4,
    "width": 1,
    "color": "#e0e0e0"
  },
  "scrollbar": {
    "width": 6,
    "track_color": "#f0f0f0",
    "thumb_color": "#c0c0c0"
  }
}
```

#### 实现
- CSS Variables驱动主题切换
- 皮肤文件存储在 `skins/` 目录
- 支持在线皮肤仓库下载
- 皮肤预览功能

---

### 3.6 数据存储模块 (Data Store)

#### 数据库表结构
```sql
-- 分组表
CREATE TABLE groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    group_type TEXT NOT NULL,
    icon TEXT,
    sort_order INTEGER DEFAULT 0,
    is_expanded INTEGER DEFAULT 1,
    is_locked INTEGER DEFAULT 0,
    password TEXT,
    created_at INTEGER NOT NULL
);

-- 快捷方式表
CREATE TABLE shortcuts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    target TEXT NOT NULL,
    icon_path TEXT,
    icon_cache TEXT,
    args TEXT,
    work_dir TEXT,
    run_type TEXT DEFAULT 'normal',
    shortcut_type TEXT NOT NULL,
    group_id TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0,
    use_count INTEGER DEFAULT 0,
    last_used INTEGER,
    created_at INTEGER NOT NULL,
    hotkey TEXT,
    note TEXT,
    FOREIGN KEY (group_id) REFERENCES groups(id)
);

-- 热键表
CREATE TABLE hotkeys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key_combination TEXT NOT NULL UNIQUE,
    action_type TEXT NOT NULL,
    action_target TEXT,
    enabled INTEGER DEFAULT 1
);

-- 计划任务表
CREATE TABLE scheduled_tasks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    task_type TEXT NOT NULL,
    target TEXT NOT NULL,
    trigger_type TEXT NOT NULL,
    trigger_config TEXT NOT NULL,
    enabled INTEGER DEFAULT 1,
    last_run INTEGER,
    created_at INTEGER NOT NULL
);

-- 配置表
CREATE TABLE config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
```

---

### 3.7 插件系统 (Plugin System)

#### 插件接口
```typescript
interface VStartPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  icon: string;

  // 生命周期
  onInit(): Promise<void>;
  onDestroy(): Promise<void>;

  // 渲染
  render(): React.ReactNode;

  // 配置
  getConfig?(): Record<string, any>;
  setConfig?(config: Record<string, any>): void;
}
```

#### 插件注册
```typescript
// plugins/weather/index.ts
export const weatherPlugin: VStartPlugin = {
  id: 'weather',
  name: '天气预报',
  version: '1.0.0',
  description: '显示当前城市天气',
  icon: '🌤️',

  async onInit() { /* 初始化 */ },
  async onDestroy() { /* 清理 */ },
  render() { return <WeatherWidget />; },
};
```

---

## 4. 前端组件架构

```
src/
├── App.tsx                    # 应用入口
├── main.tsx                   # 渲染入口
├── components/
│   ├── layout/
│   │   ├── MainWindow.tsx     # 主窗口容器
│   │   ├── Sidebar.tsx        # 左侧分组导航
│   │   ├── ContentArea.tsx    # 右侧内容区
│   │   ├── TitleBar.tsx       # 自定义标题栏
│   │   └── StatusBar.tsx      # 底部状态栏
│   ├── shortcuts/
│   │   ├── ShortcutGrid.tsx   # 图标网格视图
│   │   ├── ShortcutList.tsx   # 列表视图
│   │   ├── ShortcutItem.tsx   # 单个快捷方式
│   │   ├── ShortcutEditor.tsx # 编辑对话框
│   │   └── IconPicker.tsx     # 图标选择器
│   ├── groups/
│   │   ├── GroupList.tsx      # 分组列表
│   │   ├── GroupItem.tsx      # 单个分组
│   │   └── GroupEditor.tsx    # 分组编辑
│   ├── hotkeys/
│   │   ├── HotkeyManager.tsx  # 热键管理
│   │   └── HotkeyRecorder.tsx # 热键录制
│   ├── plugins/
│   │   ├── PluginManager.tsx  # 插件管理
│   │   ├── Weather.tsx        # 天气插件
│   │   ├── Calendar.tsx       # 日历插件
│   │   └── Collector.tsx      # 收集面板
│   ├── settings/
│   │   ├── SettingsPanel.tsx  # 设置面板
│   │   ├── SkinSelector.tsx   # 皮肤选择
│   │   └── GeneralSettings.tsx# 通用设置
│   └── common/
│       ├── ContextMenu.tsx    # 右键菜单
│       ├── Dialog.tsx         # 通用对话框
│       ├── Tooltip.tsx        # 提示条
│       └── SearchBar.tsx      # 搜索栏
├── stores/
│   ├── shortcutStore.ts       # 快捷方式状态
│   ├── groupStore.ts          # 分组状态
│   ├── hotkeyStore.ts         # 热键状态
│   ├── skinStore.ts           # 皮肤状态
│   └── configStore.ts         # 配置状态
├── hooks/
│   ├── useDragDrop.ts         # 拖拽钩子
│   ├── useContextMenu.ts      # 右键菜单钩子
│   ├── useAutoHide.ts         # 自动隐藏钩子
│   └── useGlobalHotkey.ts     # 全局热键钩子
├── styles/
│   ├── variables.scss         # SCSS变量（皮肤驱动）
│   ├── global.scss            # 全局样式
│   ├── themes/                # 主题文件
│   │   ├── classic-blue.scss
│   │   ├── dark.scss
│   │   └── qq-style.scss
│   └── components/            # 组件样式
│       ├── sidebar.scss
│       ├── content.scss
│       └── shortcuts.scss
└── utils/
    ├── icon.ts                # 图标工具
    ├── path.ts                # 路径工具
    └── format.ts              # 格式化工具
```

---

## 5. IPC通信设计

### 5.1 命令定义

```rust
// src-tauri/src/commands/mod.rs

#[tauri::command]
async fn get_shortcuts(group_id: String) -> Result<Vec<Shortcut>, String>;

#[tauri::command]
async fn create_shortcut(shortcut: Shortcut) -> Result<Shortcut, String>;

#[tauri::command]
async fn update_shortcut(id: String, shortcut: Shortcut) -> Result<(), String>;

#[tauri::command]
async fn delete_shortcut(id: String) -> Result<(), String>;

#[tauri::command]
async fn launch_shortcut(id: String) -> Result<(), String>;

#[tauri::command]
async fn get_groups() -> Result<Vec<Group>, String>;

#[tauri::command]
async fn create_group(group: Group) -> Result<Group, String>;

#[tauri::command]
async fn update_group(id: String, group: Group) -> Result<(), String>;

#[tauri::command]
async fn delete_group(id: String) -> Result<(), String>;

#[tauri::command]
async fn register_hotkey(hotkey: Hotkey) -> Result<(), String>;

#[tauri::command]
async fn unregister_hotkey(id: String) -> Result<(), String>;

#[tauri::command]
async fn get_skins() -> Result<Vec<SkinInfo>, String>;

#[tauri::command]
async fn apply_skin(skin_id: String) -> Result<(), String>;

#[tauri::command]
async fn dock_window(position: String) -> Result<(), String>;

#[tauri::command]
async fn set_window_opacity(opacity: f64) -> Result<(), String>;

#[tauri::command]
async fn extract_icon(path: String) -> Result<String, String>;

#[tauri::command]
async fn search_shortcuts(query: String) -> Result<Vec<Shortcut>, String>;
```

---

## 6. 文件结构

```
GStart/
├── docs/                          # 文档
│   ├── 01-requirements.md
│   ├── 02-design.md
│   └── 03-plan.md
├── src-tauri/                     # Tauri后端
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── src/
│   │   ├── main.rs
│   │   ├── lib.rs
│   │   ├── commands/
│   │   │   ├── mod.rs
│   │   │   ├── shortcuts.rs
│   │   │   ├── groups.rs
│   │   │   ├── hotkeys.rs
│   │   │   ├── window.rs
│   │   │   └── skins.rs
│   │   ├── db/
│   │   │   ├── mod.rs
│   │   │   ├── schema.rs
│   │   │   └── migrations.rs
│   │   ├── models/
│   │   │   ├── mod.rs
│   │   │   ├── shortcut.rs
│   │   │   ├── group.rs
│   │   │   ├── hotkey.rs
│   │   │   └── config.rs
│   │   ├── services/
│   │   │   ├── mod.rs
│   │   │   ├── shortcut_service.rs
│   │   │   ├── icon_service.rs
│   │   │   ├── hotkey_service.rs
│   │   │   └── skin_service.rs
│   │   └── utils/
│   │       ├── mod.rs
│   │       └── icon_extractor.rs
│   ├── icons/
│   │   ├── icon.ico
│   │   └── icon.png
│   └── resources/
│       └── default_skins/
├── src/                           # 前端源码
│   ├── main.tsx
│   ├── App.tsx
│   ├── components/
│   ├── stores/
│   ├── hooks/
│   ├── styles/
│   └── utils/
├── public/
│   └── index.html
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── vite.config.ts
└── README.md
```

---

## 7. 构建和部署

### 7.1 开发环境
```bash
# 安装依赖
pnpm install

# 启动开发服务器
pnpm tauri dev
```

### 7.2 生产构建
```bash
# 构建应用
pnpm tauri build
```

### 7.3 输出
- Windows: `.msi` / `.exe` 安装包
- 便携版: 解压即用的文件夹

---

## 8. 实际架构（已实现）

### 8.1 实际文件结构

```
src/
├── App.tsx                         # 应用入口，初始化stores和hotkeys
├── main.tsx                        # React渲染入口
├── components/
│   ├── layout/
│   │   ├── MainWindow.tsx          # 主窗口容器，自动隐藏逻辑
│   │   ├── GroupPanel.tsx          # 核心面板：分组+快捷方式+菜单+所有弹窗
│   │   ├── TitleBar.tsx            # 自定义标题栏
│   │   ├── Sidebar.tsx             # 侧边栏（备用）
│   │   └── ContentArea.tsx         # 内容区（备用）
│   ├── shortcuts/
│   │   └── ShortcutItem.tsx        # 快捷方式项，右键菜单
│   ├── settings/
│   │   ├── SkinSelector.tsx        # 皮肤选择器
│   │   ├── HotkeySettings.tsx      # 热键设置
│   │   ├── TaskManager.tsx         # 计划任务管理
│   │   ├── SettingsDialog.tsx      # 通用设置
│   │   └── AboutDialog.tsx         # 关于对话框
│   └── plugins/
│       ├── WeatherWidget.tsx       # 天气小工具
│       ├── CalendarWidget.tsx      # 日历小工具
│       ├── NotepadWidget.tsx       # 记事本小工具
│       ├── CollectorWidget.tsx     # 收集面板
│       └── LockScreen.tsx          # 程序锁定屏幕
├── stores/
│   ├── shortcutStore.ts            # 快捷方式状态管理
│   ├── groupStore.ts               # 分组状态管理
│   ├── configStore.ts              # 配置状态管理
│   ├── hotkeyStore.ts              # 热键状态管理
│   └── skinStore.ts                # 皮肤状态管理
├── hooks/
│   └── useDragDrop.ts              # 拖拽钩子
└── styles/
    ├── global.scss                 # 全局样式
    └── variables.scss              # CSS自定义属性

src-tauri/src/
├── lib.rs                          # Tauri setup，tray菜单，插件注册
├── main.rs                         # 入口
├── commands/
│   ├── mod.rs                      # 模块导出
│   ├── shortcuts.rs                # 快捷方式CRUD命令
│   ├── groups.rs                   # 分组CRUD命令
│   ├── hotkeys.rs                  # 热键CRUD命令
│   ├── tasks.rs                    # 计划任务CRUD命令
│   ├── config.rs                   # 配置读写命令
│   ├── window.rs                   # 窗口管理命令
│   └── system.rs                   # 系统命令+导入导出
├── db/
│   └── mod.rs                      # SQLite数据库层
└── models/
    ├── mod.rs
    ├── shortcut.rs                 # 快捷方式模型
    ├── group.rs                    # 分组模型
    ├── hotkey.rs                   # 热键模型
    └── task.rs                     # 计划任务模型
```

### 8.2 IPC命令清单

| 命令 | 模块 | 说明 |
|------|------|------|
| `get_shortcuts` | shortcuts | 获取分组下的快捷方式 |
| `create_shortcut` | shortcuts | 创建快捷方式 |
| `update_shortcut` | shortcuts | 更新快捷方式 |
| `delete_shortcut` | shortcuts | 删除快捷方式 |
| `launch_shortcut` | shortcuts | 启动快捷方式 |
| `search_shortcuts` | shortcuts | 搜索快捷方式 |
| `get_groups` | groups | 获取所有分组 |
| `create_group` | groups | 创建分组 |
| `update_group` | groups | 更新分组 |
| `delete_group` | groups | 删除分组 |
| `get_config` | config | 读取配置 |
| `set_config` | config | 写入配置 |
| `get_hotkeys` | hotkeys | 获取所有热键 |
| `create_hotkey` | hotkeys | 创建热键 |
| `update_hotkey` | hotkeys | 更新热键 |
| `delete_hotkey` | hotkeys | 删除热键 |
| `get_tasks` | tasks | 获取所有计划任务 |
| `create_task` | tasks | 创建计划任务 |
| `update_task` | tasks | 更新计划任务 |
| `delete_task` | tasks | 删除计划任务 |
| `dock_window` | window | 窗口停靠 |
| `set_window_opacity` | window | 设置透明度 |
| `toggle_always_on_top` | window | 切换置顶 |
| `system_command` | system | 执行系统命令 |
| `export_data` | system | 导出所有数据 |
| `import_data` | system | 导入数据 |

### 8.3 错误提示机制（toast）

桌面应用没有浏览器的开发者工具，`console.error` 对用户等于不存在。凡是「用户主动触发、
失败后结果与预期不符」的操作，都必须给出可见反馈。

#### 实现

| 文件 | 作用 |
|------|------|
| `src/lib/toast.ts` | 进程内事件总线：`toast(text, kind)` / `notifyError(err, prefix)` / `onToast(fn)` |
| `src/components/common/ToastHost.tsx` | 右下角堆叠渲染，挂在 `MainWindow` 内 |

- 走本地总线而非 Tauri 事件：无需 IPC 往返，也不受 `emit` 广播语义影响（与 `dialogBus` 同一模式）。
- 同时最多 4 条，超出挤掉最早的；错误 5s、信息 3.2s、成功 2.8s 后自动消失，点击立即关闭。
- 颜色沿用皮肤变量（`--bg` / `--text`），仅左边框按类型区分，切皮肤后仍然协调。

#### 接入范围（判断标准）

**必须提示**：用户点了按钮、期望状态改变，但后端失败 ——
快捷方式增删改/启动、热键增删改、配置保存、分组增删改排序、计划任务保存/删除/启停。

**刻意不提示**：

- 皮肤包列表加载失败 —— 回退内置皮肤是设计内的降级，启动时弹错只会制造噪音。
- 搜索失败 —— 边打字边搜，失败弹窗会连续刷屏；清空结果已是可接受的反馈。
- 图标 / favicon 抓取失败 —— 回退 emoji 即可，属于尽力而为。
- 后台保存类（`setViewMode` 等）—— 失败不影响当前会话使用，下次启动回落默认值。

#### 两个容易踩的细节

1. **热键注册失败 ≠ 保存失败**：`create_hotkey` 先入库、再向系统注册组合键。
   注册失败时条目已在库里、UI 显示"已启用"，但按键没反应。文案必须写明「已保存，但暂不生效」，
   否则用户会反复重设却查不出原因。
2. **保存失败不要顺手 `resetForm()`**：计划任务表单原先无论成败都重置，失败时用户
   既以为存上了、填的内容也丢了。失败分支必须保留表单内容。

### 8.4 音速启动（VStart 5.x）兼容导入

目标：把旧启动器里的分组与快捷方式一次性搬过来，而不是让用户手动重建几百条。

#### 数据位置与格式

`<VStart 安装目录>/User50/`：

| 文件 | 内容 |
|------|------|
| `index.vsi` | **明文 GBK**，每行 `分组名\|#图标标签` |
| `<分组名>.vst` | 首行 `VStart50,日期,二级分组数,条目数`；`+标题` 行分隔二级分组；其余每行一条记录 |

`.vst` 每行字段（逗号分隔，**字段本身是编码后的 ASCII，不含逗号**，所以按逗号切分是安全的）：

```text
名称, 目标, 图标标记, 启动参数, 工作目录, 标志, 序号,
```

#### 解码算法

VStart 是 VB6 程序且主程序被 UPX 加壳，静态逆推向不可行；算法来自反编译结果与社区资料。

字符表 62 项，**顺序特殊**（不是标准 base64）：

```text
ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz
```

每 2 个字符还原 1 字节：

```text
p1 = 第 1 个字符在表中的下标（低位）
p2 = 第 2 个字符在表中的下标（高位）
byte = ((p2 >> 3) * 62 + p1) ^ (p2 & 7)
```

还原出的字节流是 **GBK**，必须按 936 代码页转 UTF-8。
编码端用随机数引入了多解（同一名称可能有不同密文），但解码唯一。

> 注意：字段长度可能是奇数（真实数据里出现过 33 字符的字段）。
> 解码时按 `while i + 1 < len` 处理，末位丢弃，不能假设偶数长度。

#### 两级分组（`.vst` 内部结构）

`.vst` 不是平铺的文件，而是若干段；**每段以一行 `+标题` 开始**，标题同样用上面那套编码，
只是前面多了一个 `+`：

```text
VStart50,2004-11-20,3,57
+<编码>            ← 「常用功能」的标题行（文件第 2 行就是第一个标题，不是"密钥行"）
名称,目标,...       ← 属于「常用功能」
...
+<编码>            ← 「常用软件」
...
```

关键点：`+` **不参与字符配对**，必须先剥掉再解码。否则后续字符全部错位一位，
解出来是看起来像二进制的乱码——最初就因此把标题行当成内部标记整行丢弃，
导致一级分类下的所有条目堆进同一个分组。

映射到本软件：

| VStart | GStart |
|--------|--------|
| 一级分类（`index.vsi` + `<名>.vst`） | **标签页**（`tabs`，`type` 由分类名生成且唯一） |
| 二级分组（`.vst` 内的 `+标题` 段） | **分组**（`groups`，`group_type` = 所属标签页的 `type`） |
| 条目 | 快捷方式（`group_id` 指向二级分组） |

`group_type` 必须取标签页的 `type`（界面按 `groupType === tab.type` 过滤分组），
不能按内容类型（application/url）设，否则网址分组会跑到别的标签页去。

#### 路径变量还原

| 原始写法 | 含义 | 处理 |
|----------|------|------|
| `/APP/\soft\a.exe` | 安装目录下的相对路径 | 拼到安装目录，正反斜杠混用需规整 |
| `VS:/Program Files\a.exe` | 记录「当年系统盘」 | 由用户配置（默认 `%SystemDrive%`） |
| `VU:/portableapps/a.exe` | 记录「当年用户目录」 | 由用户配置（默认 `%USERPROFILE%`） |
| `*Explorer.exe /n,::{GUID}` | 命令 + 参数写在同一字段 | 拆成 target + args，交给 `ShellExecuteW` |
| `#MonitorOff` / `!EasyPanel` / `>1+` | 内部系统动作 / 插件 / 音量命令 | 标记为不支持，导入时跳过 |

`VS:`/`VU:` 不做硬编码猜测：它们记录的是**另一台机器**的盘符布局，
本机数据里这两类共 116 条全部失效，因此映射根目录做成可配置，界面实时显示可用数。

#### 导入策略

- **同名标签页/分组追加**而不是再建一个（用户会重复点导入）：标签页按名字复用，
  分组按「标签页 `type` + 分组名」去重。
- 只勾选二级分组 → 只导该分组；勾选一级分类名表示该分类全选；默认全选「有可用条目的」分组。
- 「跳过目标不存在的条目」默认开启；关掉则全部导入，并把原始路径写进备注，便于事后辨认。
- 导入前可按 `*-vstart-` 前缀整体清除上次导入（默认开启），重复导入不会留两份。
- 图标在写库前由 `fill_icons()` 批量提取（本地 exe/文件夹/文件），网址不抓 favicon——
  网络请求会把几百条的导入拖成"卡住"，交给用户按需刷新。
- 落库走 `Database::insert_import_batch` 单事务（标签页 + 分组 + 快捷方式）：中途失败整体回滚。

#### 图标来源（三级回退）

1. **实时提取**：目标存在 → `SHGetFileInfoW` 取 HICON（.lnk / 文件夹走系统关联图标）。
2. **裸命令名还原**：目标只写了程序名（`calc.exe`、`devmgmt.msc`、`msconfig`）时，
   按 Windows 的搜索顺序还原成真实文件再提取：`%SystemRoot%\System32` → `SysWOW64` →
   Windows 目录 → 程序自身目录 → 当前目录 → `PATH`（无扩展名时按 `PATHEXT` 补全，
   再补 `.msc`/`.cpl`）→ 注册表 `App Paths`（`chrome.exe` 这类只登记在注册表的）。
   顺序可带 `%VAR%` 环境变量写法。**只影响取图标，启动仍交给 `ShellExecuteW`**，
   查找失败时不做任何猜测，照旧报错。
3. **音速启动缓存**：目标已失效（被移动/删除/换机器）时读 `VIcon.idx`（文本索引：
   序号|名称|字节偏移）+ `VIcon.VDB`（原始像素，1024B=16×16、4096B=32×32，BGRA），
   按条目名匹配后转 PNG 入库。音速启动运行时独占 `VIcon.VDB`，此时提示用户退出后再刷新。

#### 内置项（`#` / `!` / `>` 前缀）

音速启动的条目里有一批不是程序，而是它自己的标记，实测「常用功能」13 条中占 9 条：

| 标记 | 含义 | 处理 |
|------|------|------|
| `#ShutDown` `#ReBoot` `#LogOut` `#LockMe` | 关机 / 重启 / 注销 / 锁屏 | 导入为 `command`，点击时 `ExitWindowsEx` / `LockWorkStation` |
| `#MonitorOff` | 关闭显示器 | 广播 `WM_SYSCOMMAND / SC_MONITORPOWER(2)` |
| `>1+` `>1-` | 音量增减 | `keybd_event` 发 `VK_VOLUME_UP/DOWN` |
| `!EasyPanel` `!万年历` | 音速启动自带插件窗口 | 无法复刻：跳过，但把**名字**写进导入结果 |

`command` 没有实体文件，图标取音速启动自带图标集 `<安装目录>\Icons\System\<名>.ico`
（`#MonitorOff`→`Monitor.ico`、`>1+`→`MMSYS.ico`）；「我的文档 / 回收站 / 控制面板」
走 `*Explorer.exe /n,::{GUID}`，按参数里的 GUID 换成 `MyDocument/Recycle/ControlPanel.ico`。

#### 已知限制

- 音速启动缓存按**条目名**匹配，同名不同程序（如两个 `QQ.exe`）可能串图标；
  实时提取可用时优先实时提取，不会覆盖成缓存图标。
- `VS:`/`VU:` 的实际指向无法从数据推断（注册表只存安装路径），只能由用户确认。
- 条目失效率高是数据年代造成的（本项目样本跨 2004–2021 年），与解析正确性无关：
  实测 363 条中 145 条目标仍存在，`/APP/` 类路径命中率 87%。
