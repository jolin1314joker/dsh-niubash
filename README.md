# dsh-niubash

面向 **Windows 原生环境**的 DeepSeek Harness (DSH) 极速 Bash 插件：默认使用 **Niubash**，保留 **Git Bash** 作为备选与兜底，**首次启动自动安装 Niubash 及 `rg` / `fd` / `jq`**，并保持极致干净的原生工具面。

- **一键索引源安装**：通过 DSH 自定义插件市场添加索引源即可安装，无需手敲命令行。
- **默认自动装齐依赖**：首次启动时后台通过 `winget` 静默检查并安装缺失的 `Unixwin.Niubash`、`BurntSushi.ripgrep.MSVC`（`rg`）、`sharkdp.fd`（`fd`）与 `jqlang.jq`（`jq`）；不阻塞 DSH 启动，安装期间由本机 Git Bash 自动兜底，装完后自动刷新 `PATH` 生效。
- **极简工具面**：采用 Route B 私有隔离执行器（`ctx.isolate('shell')`），不修改或禁用宿主 `ctx.shell`；仅在“有 `pwsh` 无 `bash`”的 Windows 会话中注册一个干净的 `bash` 工具并隐藏 `pwsh` / `pwsh_persistent`，完整保留官方原生文件工具，无冗余逃生舱工具。
- **双后端 engine**：默认优先 **Niubash**（原生高速、无 MSYS2 `fork()` 开销、不误转 `/fn main` 类斜杠参数），遇到边缘 MSYS2 脚本可将 `shellBackend` 切回 `"gitbash"`；绝不静默回退到 PowerShell、cmd 或 WSL。
- **统一 POSIX 路径方言**：`/c/...` ↔ `C:/...`、`/tmp` ↔ `%TEMP%`、`~` ↔ `%USERPROFILE%`、`/dev/null` ↔ `NUL`、`/usr` / `/bin` / `/etc` ↔ `NIU_ROOT`（或 Git 安装根）；严格按本机白名单翻译（远端/SSH/容器工具原样透传），右侧栏文档预览自动还原 Windows 路径。
- **高速 CLI 自动感知**：自动探测 `PATH` 与 Shell `usr/bin` 中的 `rg`、`fd`、`jq`、`sg`；仅在检测到时向 `bash` 工具说明追加一行精简提示。
- **零捆绑二进制**：插件本身为纯 JS，体积轻巧，直接管理本机工具。

## 一键安装（通过 DSH 自定义插件市场，推荐）

1. 打开 DeepSeek Harness 完成初始化。进入 **「插件」**，点击「实验性插件」旁的 **「更多」**，启用 **「自定义插件市场」**。
2. 进入 **「发现 → 添加索引源」**，填入本插件的独立索引地址：

   ```text
   https://jolin1314joker.github.io/dsh-niubash/index.json
   ```

3. 在列表中选择 **DSH Niubash（极速原生 Bash）**，核对来源为 `jolin1314joker/dsh-niubash`，点击安装。
4. 安装完成后完全重启 DSH。首次启动时，插件会在后台自动通过 `winget` 检查并安装 **Niubash**、**ripgrep (`rg`)**、**fd** 与 **jq**（若机器暂未安装且存在 Git Bash，安装期间会先由 Git Bash 无缝接管）。

## 手动安装依赖（可选）

如果本机未启用 `winget`，或你希望提前手动装好依赖（也可选择将 `autoInstallDeps` 设为 `false`）：

```powershell
winget install -e Unixwin.Niubash
winget install BurntSushi.ripgrep.MSVC
winget install sharkdp.fd
winget install jqlang.jq
# 可选 AST 搜索
winget install ast-grep.ast-grep
```

## 配置项

| 字段 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `autoInstallDeps` | `true` | 启动时在后台通过 `winget` 自动安装缺失的 Niubash、`rg`、`fd`、`jq` |
| `shellBackend` | `"niubash"` | 默认 Bash 后端：`"niubash"` 或 `"gitbash"` |
| `autoFallbackToGitBash` | `true` | `niubash` 缺失且未填 `shellPath` 时自动回退到本机 Git Bash |
| `shellPath` | `""` | 显式指定 Shell 可执行文件路径（留空则自动探测） |
| `posixPaths` | `true` | 统一本机工具与提示词的 `/c/...` POSIX 路径方言 |
| `localTools` | `[]` | 额外需要路径翻译的本机工具名或 `prefix*` 通配 |
| `detectFastCli` | `true` | 自动探测 `rg` / `fd` / `jq` / `sg` 并追加单行精简提示 |
| `autoTerminalShell` | `true` | 仅在 `terminal-controller` 未手动配置 shell 时自动接管 |
| `allowUnconfined` | `false` | 默认 fail-closed：Windows 受限模式拒绝执行，设为 `true` 才允许非围栏运行 |
| `initScript` | `""` | 可选 `BASH_ENV` 初始化脚本路径（支持 `~` 展开） |

## 故障排查与调试日志

默认健康启动保持静默；需要查看探测、挂载及自动安装细节时，设置环境变量后启动 DSH：

```powershell
$env:DSH_NIUBASH_DEBUG = "1"
```

自动安装状态与 24 小时失败冷却记录保存在 `~/.dsh/dsh-niubash/bootstrap-state.json`。如需强制立即重试，删除该文件后重启 DSH 即可。

## 安全说明

Windows 上受限模式（`read-only` / `workspace-write` / 未解析策略）默认采用 **fail-closed**：在启动进程前拒绝执行，避免无围栏写入。`danger-full-access` 会话正常执行。

## 本地开发与测试

```powershell
npm test
npm pack --dry-run
```

## License

MIT
