<div align="center">
  <img src="assets/logo.svg" width="112" height="112" alt="dsh-niubash Icon" />
  <h1>dsh-niubash</h1>
  <p>
    <strong>开箱即用的 Windows 原生 DSH 极速 Bash 插件：随包内置 Niubash + rg/fd/jq，装完重启直接用</strong><br />
    <em>All-in-one Windows-native Bash plugin for DeepSeek Harness — bundles Niubash, rg, fd, and jq with zero winget or external downloads</em>
  </p>

  <p>
    <a href="./package.json"><img src="https://img.shields.io/badge/Version-0.3.2-4F8CFF.svg?style=flat-square" alt="Version 0.3.1" /></a>
    <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.1-4F8CFF.svg?style=flat-square" alt="DSH >=0.2.2-rc.1" />
    <img src="https://img.shields.io/badge/Platform-Windows%20x64-0078D6.svg?style=flat-square" alt="Windows x64" />
    <img src="https://img.shields.io/badge/Node-%3E%3D22-339933.svg?style=flat-square" alt="Node >=22" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22C55E.svg?style=flat-square" alt="License MIT" /></a>
  </p>

  <p>
    <a href="#-安装与使用--installation--usage">一键安装</a> ·
    <a href="#-工作链路--how-it-works">工作链路</a> ·
    <a href="#-核心功能--features">核心功能</a> ·
    <a href="#-安全与边界--security--boundaries">安全与边界</a> ·
    <a href="#-配置项--configuration">配置项</a> ·
    <a href="#-本地开发与排错--development--debugging">本地开发</a>
  </p>
</div>

---

## ✨ 项目简介 / Overview

**中文**：在 Windows 上跑 DeepSeek Harness (DSH) 时，默认 `pwsh` 很容易让模型在引号转义、管道语法和路径写法上反复翻车；而 `winget` 在很多本机环境下又容易受网络或权限影响直接崩溃。`dsh-niubash` 直接把 **Niubash v1.5.8、`ripgrep (rg) 16.0.0`、`fd 10.5.2` 和 `jq 1.8.2`** 全部随包内置（约 43 MB）：**从插件源一键安装后重启 DSH，系统自带 `tar.exe` 自动在本地完成一次解压并注入 `PATH`，无需 `winget`、无需再连外网、无需弹窗装依赖**，同时保留本机 Git Bash 作为备选与兜底，不碰官方原生文件工具。

**English**: Default `pwsh` on Windows trips models up on quoting, pipelines, and path styles, while relying on `winget` breaks on restricted or offline machines. `dsh-niubash` bundles **Niubash v1.5.8, `ripgrep (rg) 16.0.0`, `fd 10.5.2`, and `jq 1.8.2`** directly inside the plugin (~43 MB): **install once from the plugin index, restart DSH, and Windows built-in `tar.exe` unpacks Niubash locally once and prepends all fast CLIs to `PATH`**—no `winget`, no second download, and all official native file tools remain untouched.

---

## 📐 工作链路 / How It Works

```mermaid
flowchart LR
  I["插件源一键安装<br/>(随包携带 ~43MB x64 载荷)"] --> B["首次启动 DSH"]
  B -->|"系统自带 tar.exe<br/>本地解压一次"| R["~/.dsh/dsh-niubash/runtime/<br/>Niubash v1.5.8"]
  B -->|"直接注入 PATH"| C["vendor/win32-x64/bin/<br/>rg.exe · fd.exe · jq.exe"]
  S["DSH 会话 (Windows)"] -->|"有 pwsh 无 bash"| M["Route B 隔离执行器<br/>ctx.isolate('shell')"]
  M -->|"默认主后端"| R
  M -->|"手动切换 / 兜底"| G["Git Bash (bash.exe)"]
  S -->|"隐藏"| W["pwsh / pwsh_persistent"]
  S -->|"官方文件工具"| P["路径方言翻译<br/>/c/... ↔ C:/..."]
```

---

## 📥 安装与使用 / Installation & Usage

1. 打开 DeepSeek Harness，进入 **「插件」** → 点击「实验性插件」旁的 **「更多」** → 启用 **「自定义插件市场」**。
2. 进入 **「发现 → 添加索引源」**，填入统一插件索引源地址（详见 [dsh-plugin-index](https://github.com/jolin1314joker/dsh-plugin-index)）：

   ```text
   https://jolin1314joker.github.io/dsh-plugin-index/index.json
   ```

3. 选择 **DSH Niubash（极速原生 Bash）**，核对来源为 `jolin1314joker/dsh-niubash` 后安装。
4. **完全重启 DSH** —— 插件会自动在本地解压随包自带的 Niubash，并将 `rg`、`fd`、`jq` 注入 `PATH`，**直接可用，不再弹窗也不再依赖 `winget`**。

> [!TIP]
> 原独立索引地址 `https://jolin1314joker.github.io/dsh-niubash/index.json` 仍保留可用；推荐统一使用上方 `dsh-plugin-index` 索引源（同一索引源同时收录 [`dsh-re-skills`](https://github.com/jolin1314joker/dsh-re-skills) 等后续插件）。

> [!NOTE]
> 仅针对尚未包含载荷的源码开发/非 x64 环境保留了交互式 `winget` 安装向导兜底（带外网提醒与进度条）；正常从索引源安装的 Windows x64 用户不会看到该弹窗。

---

## 🚀 核心功能 / Features

| 模块 / Module | 中文说明 | English Description |
| :--- | :--- | :--- |
| **开箱即用载荷 / Bundled Runtime** | 随包内置 Windows x64 版 **Niubash v1.5.8**、`rg 16.0.0`、`fd 10.5.2`、`jq 1.8.2`，首次启动纯本地解压一次，零 `winget`、零二次下载。 | Ships Windows x64 **Niubash v1.5.8**, `rg 16.0.0`, `fd 10.5.2`, and `jq 1.8.2` inside the plugin; unpacks locally once on first boot with zero `winget`. |
| **双后端切换 / Dual Backend** | 默认优先 **Niubash**（无 MSYS2 `fork()` 开销，不误转 `/fn main` 等斜杠参数）；遇到边缘 MSYS2 脚本可将 `shellBackend` 切到 `"gitbash"`。 | Prefers native **Niubash** (no MSYS2 `fork()` overhead, keeps `/fn main` flags intact); supports switching to local **Git Bash** via `shellBackend`. |
| **极简工具面 / Clean Tool Face** | 每会话仅注册 1 个 `bash` 工具并隐藏 `pwsh` / `pwsh_persistent`，无冗余工具或输出压缩层，100% 保留官方原生文件工具。 | Registers a single `bash` tool and hides `pwsh` / `pwsh_persistent` per session; zero extra tools, keeping all official file tools untouched. |
| **路径方言统一 / Path Dialect** | 自动翻译 `/c/...` ↔ `C:/...`、`/tmp` ↔ `%TEMP%`、`~` ↔ `%USERPROFILE%`、`/dev/null` ↔ `NUL`、`NIU_ROOT` 目录；右侧栏预览自动还原 Windows 路径。 | Translates `/c/...`, `/tmp`, `~`, `/dev/null`, and virtual shell roots across local tools and rescues right-sidebar document preview links. |
| **高速 CLI 感知 / Fast CLI Hint** | 自动探测 `PATH` 及随包目录中的 `rg`、`fd`、`jq`、`sg`；仅在存在时向 `bash` 工具说明追加一行精简提示。 | Detects `rg`, `fd`, `jq`, and `sg` across `PATH` and bundled bin dir; appends one concise hint line only when available. |
| **侧栏终端接管 / Terminal Adopt** | 仅在官方 `terminal-controller` 未手动配置 shell 时，将其默认项设置为当前已验证的 Niubash 或 Git Bash。 | Sets `terminal-controller`'s default shell only when no user-defined shell is already configured. |

---

## 🔒 安全与边界 / Security & Boundaries

- **不碰宿主执行器**：使用 `ctx.isolate('shell')` 创建私有执行器，不修改或禁用宿主 `ctx.shell`（官方 `dsh-pwsh-sandbox` 保持原位）。
- **不碰原生文件工具**：不替换 `read` / `write` / `edit` / `glob` / `grep` / `read_image` / `present`。
- **随包载荷来源透明**：全部第三方二进制直接取自官方 GitHub Releases，未做修改，版权与许可声明见 [NOTICE](./NOTICE)。
- **绝不偷换 Shell**：找不到 Bash 时只会在 Niubash ↔ Git Bash 间按配置切换，**绝不**静默回退到 PowerShell、cmd 或 WSL。
- **远端工具零误伤**：路径翻译严格限制在本机工具白名单内（及你填写的 `localTools`），SSH / WSL / 容器等远端工具收到的参数保持原样。
- **受限模式默认 Fail-Closed**：Windows 上的 `read-only` / `workspace-write` / 未解析策略在启动进程前直接拒绝，避免无围栏写入；仅 `danger-full-access` 直接执行（或显式开启 `allowUnconfined`）。
- **随时干净退出**：停用或卸载本插件即可恢复官方默认行为；如需清理本地解压缓存，删除 `~/.dsh/dsh-niubash/runtime/` 即可。

---

## ⚙️ 配置项 / Configuration

| 字段 / Key | 默认值 / Default | 说明 / Description |
| :--- | :--- | :--- |
| `promptInstallDeps` | `true` | 仅在随包载荷缺失时弹出 `winget` 安装向导兜底 |
| `shellBackend` | `"niubash"` | 默认 Bash 后端：`"niubash"` 或 `"gitbash"` |
| `autoFallbackToGitBash` | `true` | `niubash` 不可用且未填 `shellPath` 时自动回退到本机 Git Bash |
| `shellPath` | `""` | 显式指定 Shell 可执行文件路径（留空则自动探测） |
| `posixPaths` | `true` | 统一本机工具与提示词的 `/c/...` POSIX 路径方言 |
| `localTools` | `[]` | 额外需要路径翻译的本机工具名或 `prefix*` 通配 |
| `detectFastCli` | `true` | 自动探测 `rg` / `fd` / `jq` / `sg` 并追加单行精简提示 |
| `autoTerminalShell` | `true` | 仅在 `terminal-controller` 未手动配置 shell 时自动接管 |
| `allowUnconfined` | `false` | 默认 fail-closed；设为 `true` 才允许受限模式非围栏执行 |
| `initScript` | `""` | 可选 `BASH_ENV` 初始化脚本路径（支持 `~` 展开） |

---

## 🛠️ 本地开发与排错 / Development & Debugging

```powershell
git clone https://github.com/jolin1314joker/dsh-niubash.git
cd dsh-niubash
npm test
npm pack --dry-run
```

默认健康启动静默；排查探测、挂载或解压详情时设置环境变量后启动 DSH：

```powershell
$env:DSH_NIUBASH_DEBUG = "1"
```

---

## 🙏 致谢 / Acknowledgements

- [unixwin/niubash](https://github.com/unixwin/niubash) — 原生 Windows Bash（Rubash + WinuxCmd）
- [BurntSushi/ripgrep](https://github.com/BurntSushi/ripgrep) · [sharkdp/fd](https://github.com/sharkdp/fd) · [jqlang/jq](https://github.com/jqlang/jq) — 内置高速 CLI 工具
- [KannaKuron/dsh-gitbash-shell](https://github.com/KannaKuron/dsh-gitbash-shell) — Route B 隔离执行器与路径方言架构参考
- [DeepSeek Harness](https://github.com/deepseek-ai) — 宿主插件生态

---

## 📄 许可协议 / License

插件源码采用标准 [MIT License](./LICENSE)；随包分发的第三方二进制载荷遵循其各自上游许可，详见 [NOTICE](./NOTICE)。
