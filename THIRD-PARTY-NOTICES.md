# 第三方组件与许可声明

本项目（GStart）自身代码以 **MIT 许可证**发布，详见 [LICENSE](LICENSE)。

下面是本项目运行时依赖的第三方组件及其许可证。所有组件均按其原始许可证使用，本项目未修改其许可条款。

> 本仓库**不包含**任何第三方软件（包括「音速启动 / VStart」）的程序、代码、图标、皮肤或示例数据。

## 一、前端依赖

| 组件 | 版本 | 许可证 |
| --- | --- | --- |
| @tauri-apps/api | 2.11.0 | Apache-2.0 OR MIT |
| @tauri-apps/plugin-dialog | 2.7.0 | MIT OR Apache-2.0 |
| @tauri-apps/plugin-fs | 2.5.0 | MIT OR Apache-2.0 |
| @tauri-apps/plugin-global-shortcut | 2.3.1 | MIT OR Apache-2.0 |
| @tauri-apps/plugin-notification | 2.3.3 | MIT OR Apache-2.0 |
| @tauri-apps/plugin-shell | 2.3.5 | MIT OR Apache-2.0 |
| react | 18.3.1 | MIT |
| react-dom | 18.3.1 | MIT |
| zustand | 4.5.7 | MIT |

Tauri 系列为 MIT 与 Apache-2.0 双许可，本项目按 **MIT** 使用。

## 二、后端（Rust）依赖

| 组件 | 版本 | 许可证 |
| --- | --- | --- |
| tauri | 2.11.3 | Apache-2.0 OR MIT |
| tauri-plugin-global-shortcut | 2.3.1 | Apache-2.0 OR MIT |
| tauri-plugin-shell | 2.3.5 | Apache-2.0 OR MIT |
| tauri-plugin-fs | 2.5.1 | Apache-2.0 OR MIT |
| tauri-plugin-dialog | 2.7.1 | Apache-2.0 OR MIT |
| tauri-plugin-notification | 2.3.3 | Apache-2.0 OR MIT |
| serde / serde_json | 1.0.x | MIT OR Apache-2.0 |
| rusqlite | 0.31.0 | MIT |
| tokio | 1.52.3 | MIT |
| uuid | 1.23.4 | Apache-2.0 OR MIT |
| chrono | 0.4.45 | MIT OR Apache-2.0 |
| base64 | 0.22.1 | MIT OR Apache-2.0 |
| image | 0.25.10 | MIT OR Apache-2.0 |
| windows-sys | 0.59.0 | MIT OR Apache-2.0 |

上述组件的完整许可证文本随各自源码包分发，可在 `node_modules/<包名>/LICENSE`、`~/.cargo/registry/src/<源>/<包名>-<版本>/LICENSE*` 中查阅。

## 三、开发与构建工具（不随发行版分发）

TypeScript（Apache-2.0）、Vite / Vitest / Sass / jsdom（MIT）、@testing-library/*（MIT）、@vitejs/plugin-react（MIT）。这些仅用于本地开发与测试。

## 四、图标

- `src-tauri/icons/app-icon.svg` 及应用图标：由本项目自行绘制。
- 界面线性图标（`src/components/common/Icon.tsx`）：为本项目自行绘制的 SVG 路径，未直接复制第三方图标库文件；其视觉规范（24×24 视框、1.6 描边、跟随文字色）参考了 **Lucide** 的设计约定。为尊重其设计成果，附 Lucide 的许可文本如下。

```
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).
All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

## 五、运行期提取的图标

程序会把用户本机 EXE/DLL/ICO 的图标提取出来，写入用户本机数据库 `data/gstart.db`，仅用于在本机界面显示。这些图标**不会**被提交到本仓库，也不会随发行包分发。
