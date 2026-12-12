# 参与贡献

感谢你愿意花时间改进 GStart。这个项目由个人维护，节奏不快，但每个有效的反馈都会被认真读。

## 仓库在哪

| 平台 | 地址 | 用途 |
|------|------|------|
| GitHub | https://github.com/okuc/GStart | **主仓库**，Issue / PR / Release 都在这里 |
| Gitee | https://gitee.com/{{GITEE_OWNER}}/GStart | 国内镜像，方便访问；Issue 同样会看 |

两个平台的代码内容一致，但**请不要在两边重复提交同一个 Issue 或 PR**，选一个就好，避免跟踪混乱。

## 环境准备

| 依赖 | 版本 | 说明 |
|------|------|------|
| Node.js | >= 20 | Vitest 4 要求 |
| pnpm | >= 8 | 本项目使用 pnpm，不要混用 npm / yarn |
| Rust | >= 1.77 | Tauri 2 的下限 |
| Visual Studio Build Tools | 2022 | 勾选「使用 C++ 的桌面开发」 |

Windows 下还需要 WebView2 Runtime（Win10/11 通常已内置）。

```bash
pnpm install
pnpm tauri dev      # 开发模式，前端热更新
```

## 常用命令

```bash
pnpm build                 # tsc 类型检查 + vite 构建
pnpm test                  # 前端单元测试（Vitest）
cd src-tauri && cargo test # 后端单元测试（3 个 ignored 用例需要真实桌面会话）
cd src-tauri && cargo fmt  # 提交前格式化 Rust 代码
pnpm tauri build --bundles nsis   # 打 Windows 安装包
```

## 代码约定

- **前端**：React 18 + TypeScript，状态用 Zustand，样式用 SCSS（组件同名 `.scss` 文件）。UI 文本用中文，与现有界面保持一致。
- **后端**：命令按领域放在 `src-tauri/src/commands/`，不要把耗时操作放在 UI 线程（同步命令会卡死窗口），统一走 `async` + 后台线程或 `spawn_blocking`。
- **数据库**：访问统一走 `db/` 层，不在命令里拼 SQL。
- **图标**：界面图标是内联线性 SVG，不引入第三方图标库，不发网络请求。
- **窗口尺寸**：主窗口默认宽 300px 且可调，新增界面必须在窄窗口下不裁切、不溢出。

## 提交信息

沿用 Conventional Commits，与现有历史一致：

```
feat: 相对路径多基准回退 (v1.4.10)
fix(menu): 子菜单改用纯 CSS 相对定位
docs: 记录第十二轮
```

版本号同时存在于 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`，发版时三处要一起改。

## 提交 PR

1. Fork 后从 `master` 切分支，命名如 `fix/import-group`、`feat/quick-search`。
2. 一个 PR 只做一件事，不要把无关重构混进来。
3. 提交前跑一遍 `pnpm build && pnpm test`，涉及后端时再跑 `cargo fmt --check && cargo test`。
4. 界面改动请附截图，说明在窄窗口下的表现。
5. PR 描述里写清「为什么改」，而不只是「改了什么」。

## 不要提交的内容

`node_modules/`、`dist/`、`release/`、`src-tauri/target/`、`data/`（本机数据库）、以及任何含个人路径或账号的日志。这些已在 `.gitignore` 中排除。

## 行为准则

- 对事不对人。可以尖锐地讨论技术方案，不要攻击提交者。
- 不接受把本项目改造成「复刻某商业软件」的提案，兼容导入是特性，不是目标。
- 不接受提交他人的程序、图标、皮肤或数据文件。

## 许可

提交的代码默认以 [MIT](LICENSE) 许可发布。
