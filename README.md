<div align="center">
  <img src="assets/logo.svg" width="112" height="112" alt="dsh-niubash Icon" />
  <h1>dsh-niubash</h1>
  <p>
    <strong>把 Windows 上难用的 PowerShell 换成干净的 Niubash（保留 Git Bash 备选），不改原生文件工具、不做多余抽象</strong><br />
    <em>A minimal Windows-native Bash plugin for DeepSeek Harness — Niubash primary, Git Bash fallback, zero tool bloat</em>
  </p>

  <p>
    <a href="./package.json"><img src="https://img.shields.io/badge/Version-0.2.0-4F8CFF.svg?style=flat-square" alt="Version 0.2.0" /></a>
    <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.1-4F8CFF.svg?style=flat-square" alt="DSH >=0.2.2-rc.1" />
    <img src="https://img.shields.io/badge/Platform-Windows%20Native-0078D6.svg?style=flat-square" alt="Windows Native" />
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

**中文**：在 Windows 上跑 DeepSeek Harness (DSH) 时，默认 `pwsh` 很容易让模型在引号转义、管道语法和路径写法上反复翻车；而重型工具包又常会替换官方文件工具、往系统提示词里塞上千 Token 规则，反而拖累 Flash 类模型的判断力。`dsh-niubash` 只干一件事：**把命令工具干净地换成更快的原生 Niubash（保留 Git Bash 兜底/备选），统一本机 `/c/...` 路径写法，并在缺少依赖时弹窗带你一键装齐**——不碰官方文件工具、不做输出压缩、不在后台偷跑安装。

**English**: Default `pwsh` on Windows trips models up on quoting, pipelines, and path styles, while heavy toolkits often replace native file tools and bloat system prompts—hurting Flash-class models. `dsh-niubash` does one job cleanly: **it swaps the session shell to fast native Niubash (keeping Git Bash as fallback/override), unifies local `/c/...` paths, and opens an interactive setup modal when dependencies are missing**—without touching official file tools, compressing outputs, or installing silently in the background.

---

## 📐 工作链路 / How It Works

```mermaid
flowchart LR
  S["DSH 会话 (Windows)"] -->|"有 pwsh 无 bash"| M["Route B 隔离执行器<br/>ctx.isolate('shell')"]
  S -->|"官方文件工具"| P["路径方言翻译<br/>/c/... ↔ C:/..."]
  M -->|"默认主后端"| N["Niubash (niu.exe)"]
  M -->|"缺失回退 / 手动切换"| G["Git Bash (bash.exe)"]
  S -->|"隐藏"| W["pwsh / pwsh_persistent"]
  U["Browser 启动检查"] -->|"发现缺失组件"| D["弹窗向导 (network notice)<br/>点击「一键安装」→ winget + 进度条"]
```

---

## 📥 安装与使用 / Installation & Usage

### 1. 通过 DSH 自定义插件市场一键安装（推荐）

1. 打开 DeepSeek Harness，进入 **「插件」** → 点击「实验性插件」旁的 **「更多」** → 启用 **「自定义插件市场」**。
2. 进入 **「发现 → 添加索引源」**，填入本插件独立索引地址：

   ```text
   https://jolin1314joker.github.io/dsh-niubash/index.json
   ```

3. 选择 **DSH Niubash（极速原生 Bash）**，核对来源为 `jolin1314joker/dsh-niubash` 后安装。
4. 完全重启 DSH。

### 2. 弹窗一键安装缺失组件

重启进入 DSH 后，若本机尚未安装 `Niubash`、`ripgrep (rg)`、`fd` 或 `jq`，插件会弹出安装窗口：

- 列出当前 **缺失组件**，顶部附带 **网络环境提醒**（通过 `winget` 从外网拉取安装包，需能正常访问 GitHub / winget 源）。
- 点击 **「一键安装」** 后显示实时进度条和当前安装项。
- 若个别项因网络失败，可点 **「重试失败项」** 或复制弹窗里的命令手动执行。
- 全部显示 **「安装完成」** 后，点击 **「完成」** 并重启 DSH 即可完整使用。

> [!NOTE]
> 若你更习惯提前手动安装，或本机没有 `winget`，可直接运行：
> ```powershell
> winget install -e Unixwin.Niubash
> winget install BurntSushi.ripgrep.MSVC
> winget install sharkdp.fd
> winget install jqlang.jq
> # 可选：AST 搜索
> winget install ast-grep.ast-grep
> ```

---

## 🚀 核心功能 / Features

| 模块 / Module | 中文说明 | English Description |
| :--- | :--- | :--- |
| **双后端切换 / Dual Backend** | 默认优先 **Niubash**（无 MSYS2 `fork()` 开销，不误转 `/fn main` 等斜杠参数）；缺失时自动由本机 **Git Bash** 兜底，遇到边缘 MSYS2 脚本可将 `shellBackend` 切到 `"gitbash"`。 | Prefers native **Niubash** (no MSYS2 `fork()` overhead, keeps `/fn main` flags intact); falls back to local **Git Bash** and supports manual switching via `shellBackend`. |
| **极简工具面 / Clean Tool Face** | 每会话仅注册 1 个 `bash` 工具并隐藏 `pwsh` / `pwsh_persistent`，无 `pathTool`、`pwshTool`、自定义文件工具或压缩层，100% 保留官方原生文件工具。 | Registers a single `bash` tool and hides `pwsh` / `pwsh_persistent` per session; zero extra tools, keeping all official file tools untouched. |
| **交互安装向导 / Setup Modal** | 启动检测到缺失组件时弹窗引导，带外网提醒、实时进度条、逐项状态徽章、失败重试与手动命令兜底，绝不静默后台安装。 | Prompts on startup when dependencies are missing with a network notice, live progress bar, retry button, and manual command fallback—no silent installs. |
| **路径方言统一 / Path Dialect** | 自动翻译 `/c/...` ↔ `C:/...`、`/tmp` ↔ `%TEMP%`、`~` ↔ `%USERPROFILE%`、`/dev/null` ↔ `NUL`、`NIU_ROOT` 目录；右侧栏预览自动还原 Windows 路径。 | Translates `/c/...`, `/tmp`, `~`, `/dev/null`, and virtual shell roots across local tools and rescues right-sidebar document preview links. |
| **高速 CLI 感知 / Fast CLI Hint** | 自动探测 `PATH` 与 Shell `usr/bin` 下的 `rg`、`fd`、`jq`、`sg`；仅在存在时追加一行简短提示（约 15–25 Token）。 | Probes `PATH` and shell `usr/bin` for `rg`, `fd`, `jq`, and `sg`; appends one crisp hint line only when at least one is found. |
| **侧栏终端接管 / Terminal Adopt** | 仅在官方 `terminal-controller` 未手动配置 shell 时，将其默认项设置为当前已验证的 Niubash 或 Git Bash。 | Sets `terminal-controller`'s default shell only when no user-defined shell is already configured. |

---

## 🔒 安全与边界 / Security & Boundaries

- **不碰宿主执行器**：使用 `ctx.isolate('shell')` 创建私有执行器，不修改或禁用宿主 `ctx.shell`（官方 `dsh-pwsh-sandbox` 保持原位）。
- **不碰原生文件工具**：不替换 `read` / `write` / `edit` / `glob` / `grep` / `read_image` / `present`。
- **绝不静默安装或偷换 Shell**：`winget` 仅在你点击「一键安装」后才触发；找不到 Bash 时只会在 Niubash ↔ Git Bash 间按配置切换，**绝不**静默回退到 PowerShell、cmd 或 WSL。
- **远端工具零误伤**：路径翻译严格限制在本机工具白名单内（及你填写的 `localTools`），SSH / WSL / 容器等远端工具收到的参数保持原样。
- **受限模式默认 Fail-Closed**：Windows 上的 `read-only` / `workspace-write` / 未解析策略在启动进程前直接拒绝，避免无围栏写入；仅 `danger-full-access` 直接执行（或由你显式开启 `allowUnconfined`）。
- **随时干净退出**：停用或卸载本插件即可恢复官方默认行为，不残留二进制捆绑文件。

---

## ⚙️ 配置项 / Configuration

| 字段 / Key | 默认值 / Default | 说明 / Description |
| :--- | :--- | :--- |
| `promptInstallDeps` | `true` | Windows 启动检测到缺失组件时弹出安装向导（不静默后台安装） |
| `shellBackend` | `"niubash"` | 默认 Bash 后端：`"niubash"` 或 `"gitbash"` |
| `autoFallbackToGitBash` | `true` | `niubash` 缺失且未填 `shellPath` 时自动回退到本机 Git Bash |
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

默认健康启动静默；排查探测、挂载或安装详情时设置环境变量后启动 DSH：

```powershell
$env:DSH_NIUBASH_DEBUG = "1"
```

---

## 🙏 致谢 / Acknowledgements

- [unixwin/niubash](https://github.com/unixwin/niubash) — 原生 Windows Bash（Rubash + WinuxCmd）
- [KannaKuron/dsh-gitbash-shell](https://github.com/KannaKuron/dsh-gitbash-shell) — Route B 隔离执行器与路径方言架构参考
- [DeepSeek Harness](https://github.com/deepseek-ai) — 宿主插件生态

---

## 📄 许可协议 / License

本项目采用标准 [MIT License](./LICENSE)。
