# GStart 测试文档

## 1. 测试策略

### 1.1 测试层级

| 层级 | 工具 | 覆盖范围 |
|------|------|----------|
| 单元测试 | Vitest | Zustand stores、工具函数、纯逻辑 |
| 组件测试 | Vitest + React Testing Library | UI组件渲染、交互、事件 |
| 集成测试 | Vitest | store + 组件联动 |
| Rust单元测试 | cargo test | 数据库层、模型序列化 |

### 1.2 测试环境

- 前端：Vitest + jsdom + React Testing Library
- 后端：cargo test (Rust内置)
- Mock策略：Tauri API全部mock，避免真实IPC调用

---

## 2. 测试用例清单

### 2.1 Store层测试

#### 2.1.1 skinStore（皮肤状态管理）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| SK-001 | 默认皮肤为classic-blue | 初始状态 | currentSkinId === "classic-blue" |
| SK-002 | 内置5种皮肤 | 访问skins数组 | length === 5 |
| SK-003 | 每种皮肤有完整颜色配置 | 遍历skins | 每个skin.colors有19个属性 |
| SK-004 | getCurrentSkin返回当前皮肤 | 设置currentSkinId | 返回对应skin对象 |
| SK-005 | 无效ID回退到第一个 | 设置不存在的ID | 返回classic-blue |
| SK-006 | setSkin更新状态 | setSkin("dark") | currentSkinId === "dark" |
| SK-007 | setSkin保存到后端 | setSkin("green") | invoke("set_config")被调用 |
| SK-008 | applySkin设置CSS属性 | applySkin(skin) | document.documentElement.style有对应值 |
| SK-009 | 切皮后CSS属性更新 | 先classic-blue再dark | --bg === "#1e1e1e" |
| SK-010 | initSkin从配置加载 | invoke返回"dark" | currentSkinId === "dark" |
| SK-011 | initSkin配置为空不变 | invoke返回null | currentSkinId === "classic-blue" |

#### 2.1.2 groupStore（分组状态管理）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| GR-001 | 从后端加载分组 | invoke返回3个分组 | groups.length === 3 |
| GR-002 | 自动设置第一个为活跃 | 加载成功 | activeGroupId === 第一个分组ID |
| GR-003 | 后端失败创建默认分组 | invoke失败 | 调用3次create_group |
| GR-004 | 已有activeGroupId保持 | 先设activeGroupId再加载 | activeGroupId不变 |
| GR-005 | 创建新分组 | addGroup({...}) | groups.length增加1 |
| GR-006 | 新分组调用后端 | addGroup | invoke("create_group")被调用 |
| GR-007 | 无活跃分组时自动设为新分组 | activeGroupId=null, addGroup | activeGroupId === 新分组ID |
| GR-008 | 更新已有分组 | updateGroup("grp-1", {name:"新"}) | groups[0].name === "新" |
| GR-009 | 更新不存在的分组 | updateGroup("x", {}) | invoke不被调用 |
| GR-010 | 删除分组 | deleteGroup("grp-1") | groups.length减少1 |
| GR-011 | 删除活跃分组切换到第一个 | deleteGroup(activeGroupId) | activeGroupId === 剩余第一个 |
| GR-012 | 删除非活跃分组不影响 | deleteGroup(非活跃) | activeGroupId不变 |
| GR-013 | setActiveGroup | setActiveGroup("grp-2") | activeGroupId === "grp-2" |
| GR-014 | toggleExpand切换状态 | toggleExpand("grp-1") | isExpanded取反 |
| GR-015 | toggleExpand不存在的分组 | toggleExpand("x") | invoke不被调用 |

#### 2.1.3 shortcutStore（快捷方式状态管理）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| SC-001 | 按分组加载快捷方式 | loadShortcuts("grp-1") | 返回该分组的快捷方式 |
| SC-002 | 加载失败清空列表 | invoke失败 | shortcuts === [] |
| SC-003 | 创建快捷方式 | addShortcut({...}) | shortcuts.length增加1 |
| SC-004 | 自动生成ID和默认值 | addShortcut | id存在, useCount=0 |
| SC-005 | 创建调用后端 | addShortcut | invoke("create_shortcut") |
| SC-006 | 更新已有快捷方式 | updateShortcut("sc-1", {name:"新"}) | name更新 |
| SC-007 | 更新不存在的 | updateShortcut("x", {}) | invoke不调用 |
| SC-008 | 删除快捷方式 | deleteShortcut("sc-1") | shortcuts.length减少 |
| SC-009 | 启动快捷方式 | launchShortcut("sc-1") | invoke("launch_shortcut") |
| SC-010 | 启动后更新使用统计 | launchShortcut | useCount+1, lastUsed有值 |
| SC-011 | 搜索并保存结果 | searchShortcuts("Chrome") | searchResults有结果 |
| SC-012 | 搜索失败清空 | invoke失败 | searchResults === [] |
| SC-013 | 切换视图模式 | setViewMode("list") | viewMode === "list" |
| SC-014 | 设置搜索关键词 | setSearchQuery("test") | searchQuery === "test" |

#### 2.1.4 configStore（配置状态管理）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| CF-001 | 从后端加载配置 | loadConfig | 所有字段正确赋值 |
| CF-002 | 配置缺失用默认值 | invoke返回null | 使用默认值 |
| CF-003 | setTheme更新并保存 | setTheme("dark") | theme更新, invoke调用 |
| CF-004 | setOpacity更新并保存 | setOpacity(0.5) | opacity更新 |
| CF-005 | setDockPosition更新并保存 | setDockPosition("left") | 位置更新+dock_window调用 |
| CF-006 | setAutoHide更新并保存 | setAutoHide(false) | autoHide更新 |
| CF-007 | setAlwaysOnTop更新并保存 | setAlwaysOnTop(false) | 置顶更新+toggle调用 |
| CF-008 | setHideDelay更新并保存 | setHideDelay(1000) | hideDelay更新 |

#### 2.1.5 hotkeyStore（热键状态管理）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| HK-001 | 从后端加载热键 | loadHotkeys | hotkeys有数据 |
| HK-002 | 创建热键并注册 | addHotkey(enabled=true) | register被调用 |
| HK-003 | 禁用热键不注册 | addHotkey(enabled=false) | register不调用 |
| HK-004 | 更新热键重新注册 | updateHotkey | unregister+register |
| HK-005 | 更新不存在的 | updateHotkey("x") | invoke不调用 |
| HK-006 | 删除热键并注销 | deleteHotkey | unregister被调用 |
| HK-007 | 注册所有启用热键 | registerAll | 仅enabled的被注册 |
| HK-008 | 已注册的跳过 | isRegistered返回true | register不调用 |
| HK-009 | 注销所有热键 | unregisterAll | 全部unregister |

### 2.2 组件层测试

#### 2.2.1 CalendarWidget（日历）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| CA-001 | 渲染年份标题 | 渲染 | 显示当前年份 |
| CA-002 | 显示星期标题 | 渲染 | 日一二三四五六都在 |
| CA-003 | 关闭按钮 | 点击✕ | onClose调用 |
| CA-004 | 点击遮罩关闭 | 点击overlay | onClose调用 |
| CA-005 | 点击内容不关闭 | 点击widget | onClose不调用 |
| CA-006 | 切换月份按钮 | 渲染 | < 和 > 存在 |
| CA-007 | 点击前进切换月份 | 点击> | 月份+1 |
| CA-008 | 今天高亮 | 渲染 | .today元素存在 |

#### 2.2.2 CollectorWidget（收集面板）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| CL-001 | 渲染标题 | 渲染 | "收集面板"存在 |
| CL-002 | 空状态提示 | 渲染 | "暂无收集内容"存在 |
| CL-003 | 输入并添加 | 输入+Enter | 新内容显示 |
| CL-004 | 按钮添加 | 输入+点击添加 | 新内容显示 |
| CL-005 | 空输入不添加 | 直接Enter | 空状态仍显示 |
| CL-006 | 关闭按钮 | 点击✕ | onClose调用 |
| CL-007 | 持久化到localStorage | 添加内容 | localStorage有数据 |
| CL-008 | 加载已保存数据 | 预设localStorage | 已保存内容显示 |
| CL-009 | 删除项目 | 点击删除 | 内容消失 |

#### 2.2.3 NotepadWidget（记事本）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| NP-001 | 渲染标题 | 渲染 | "记事本"存在 |
| NP-002 | 显示文本区域 | 渲染 | textarea存在 |
| NP-003 | 关闭按钮 | 点击✕ | onClose调用 |
| NP-004 | 初始显示已保存 | 渲染 | "已保存"存在 |
| NP-005 | 输入后显示保存按钮 | 输入内容 | "保存"按钮出现 |
| NP-006 | 点击保存调用set_config | 输入+保存 | invoke("set_config") |
| NP-007 | 加载已有笔记 | invoke返回内容 | textarea有值 |

#### 2.2.4 ShortcutItem（快捷方式项）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| SI-001 | 显示名称 | 渲染 | "Chrome"存在 |
| SI-002 | 应用类型图标 | type=application | 💻显示 |
| SI-003 | 文件夹类型图标 | type=folder | 📁显示 |
| SI-004 | URL类型图标 | type=url | 🌐显示 |
| SI-005 | 双击启动 | 双击 | invoke("launch_shortcut") |
| SI-006 | 右键菜单 | 右键 | 编辑/运行/打开文件位置/删除 |
| SI-007 | tooltip完整信息 | 渲染 | title属性包含名称和路径 |

#### 2.2.5 SkinSelector（皮肤选择器）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| SS-001 | 显示标题 | 渲染 | "皮肤管理"存在 |
| SS-002 | 显示5种皮肤 | 渲染 | 5个名称都在 |
| SS-003 | 当前皮肤高亮 | currentSkinId=classic-blue | .active元素有"经典蓝" |
| SS-004 | 点击切换皮肤 | 点击"暗黑" | currentSkinId更新 |
| SS-005 | 关闭按钮 | 点击✕ | onClose调用 |
| SS-006 | 遮罩关闭 | 点击overlay | onClose调用 |
| SS-007 | 内容区不关闭 | 点击selector | onClose不调用 |
| SS-008 | 预览色块 | 渲染 | 5个.skin-preview |

#### 2.2.6 AboutDialog（关于对话框）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| AB-001 | 显示应用名 | 渲染 | "GStart"存在 |
| AB-002 | 显示副标题 | 渲染 | "音速启动"存在 |
| AB-003 | 显示版本号 | 渲染 | "1.0.0"存在 |
| AB-004 | 显示功能列表 | 渲染 | 功能项都在 |
| AB-005 | 关闭按钮 | 点击✕ | onClose调用 |
| AB-006 | 遮罩关闭 | 点击overlay | onClose调用 |

#### 2.2.7 SettingsDialog（设置对话框）

| 用例ID | 用例名称 | 输入/操作 | 预期结果 |
|--------|----------|-----------|----------|
| SD-001 | 显示标题 | 渲染 | "设置"存在 |
| SD-002 | 显示透明度 | 渲染 | "100%"显示 |
| SD-003 | 显示停靠位置 | 渲染 | 四个方向按钮 |
| SD-004 | 当前位置高亮 | dockPosition=right | "右"有active类 |
| SD-005 | 显示自动隐藏开关 | 渲染 | 复选框存在 |
| SD-006 | 显示置顶开关 | 渲染 | 复选框存在 |
| SD-007 | 关闭按钮 | 点击✕ | onClose调用 |
| SD-008 | 遮罩关闭 | 点击overlay | onClose调用 |
| SD-009 | 切换停靠位置 | 点击"左" | dockPosition更新 |
| SD-010 | 切换自动隐藏 | 点击复选框 | autoHide取反 |

---

## 3. 测试执行

### 3.1 运行命令

```bash
# 运行所有测试
pnpm test

# 监听模式
pnpm test:watch

# 带覆盖率
pnpm test:coverage
```

### 3.2 通过标准

- 所有测试用例通过
- 代码覆盖率 > 70%（stores层）
- 无测试警告或错误

### 3.3 当前实际规模（v1.4.0）

上面的用例表是 v1.0.0 阶段的快照，后续功能补齐后测试已扩展到：

| 范围 | 命令 | 规模 | 结果 |
|------|------|------|------|
| 前端单元/组件 | `pnpm test` | 15 个文件 / **156** 用例 | 全通过 |
| 后端单元 | `cargo test --offline` | **87** passed / 5 ignored | 全通过 |
| 前端构建 | `pnpm build` | 107 模块 | 通过，无警告 |
| 可执行产物 | `pnpm tauri build --bundles nsis` | — | 成功（`release/gstart.exe` + NSIS 安装包） |

**后端 5 个 ignored 用例**：图标提取与 GDI 绘制相关（需真实交互式桌面），
以及 2 个读取本机 `User50` 真实数据的 VStart 端到端用例（无数据时按设计跳过）。

**维护约定**：本文件的用例表只用于说明"测试覆盖了哪些场景"，具体数量以 `pnpm test` /
`cargo test` 的实际输出为准，不必每次改动都同步这张表。
