# AGENTS.md

tendr：Herdr App 的单一整合 Mod（`mod/`），内部按功能拆分为静态模块。

## 三个命令，两套东西，别搞混

| 命令 / 程序 | 是什么 | 仓库 |
|---|---|---|
| `herdr` | **旧的**终端多路复用器 CLI（本机 0.9.5）。TUI，一套独立产品，**和下面两个没有任何关系**，本仓库不针对它开发 | <https://github.com/herdrdev/herdr> |
| `hc`（`herdr-core`） | **服务端**（本机 0.1.18）。真正跑每个终端和 agent 的那个进程，`hc` 是它的 CLI | <https://github.com/herdrdev/herdr-core> |
| `herdr-app`（`herdr-gpui`） | **新的桌面程序**（GPUI）。core 的前端，通过 socket 控制 core；本仓库的 Mod 跑在它里面 | <https://github.com/herdrdev/herdr-app> |

`herdr-core` + `herdr-app` 是**同一套**：app 负责“你看到什么”（layout、mod、窗口），core 负责“跑什么”（终端、PTY、agent）。老的 `herdr` CLI 是前一代产品，跟这套没有任何代码或协议关系 —— 文档里看到 `herdr` 和 `herdr-app` 混着写，先问一句是哪个。

由此带来的分工，直接影响能做什么：

- **改界面**走 app 侧：Mod + `layout.json` + host API（`props`、`layout()`、`run("layout.select")`、`openOverlay` …）。
- **往终端里写字**只能走 core 侧：app 的 host API 里没有任何写入接口（`run()` 的 `terminal.*` 只有 `open/kill/keep/park/peek/show/copy/paste/right_click/scroll`，而 `terminal.paste` 粘的是系统剪贴板，Mod 没有写剪贴板的 API）。要发就得 `exec("hc", ["send", "<addr>", text])` / `["keys", "<addr>", "enter"]`。
- 终端地址是精确的：hc 启动的每个终端带 `HC_TERMINAL_ID`，进程里读 `process.env.HC_TERMINAL_ID` 就是自己的地址（本机 `pi` 进程实测有此变量）；`hc get <addr> --json` 还能反向拿 `foreground.pid`。
- 文档里的命令名也别混：`herdr-app do <action>` 是 app 侧动作（要求 app 在运行），`hc ...` 是 core，`herdr ...` 是旧那套。

两边的源码就放在 `vendor/herdr-core/`、`vendor/herdr-app/`（`git clone --recurse-submodules`，**不进仓库**，只在本地参考）。想确认某个 API 是否存在、某个字段到底什么意思，先读这两个目录，别猜；更新用 `git -C vendor/<name> pull`。

怎么在这两个仓库里找东西，看 `docs/herdr-source-index.md`：按「文件 + 符号名」索引到具体实现（host API 在 `mods.rs` 的 `.function(...)`、动作与参数在 `commands.rs` 的 `COMMANDS`、终端写入在 core 的 `input.rs`）。

## 现在是什么阶段

开发中，实际上只有作者一人在用。**不写兼容代码。**

- 不写迁移分支：旧 Mod 名、旧 Layout 结构、旧状态文件，一律不管。要换就直接换掉，重装或删了重来。
- 不留 `legacy` / `old` / `backward compat` 这类分支和注释；该删的代码直接删。
- 等真有第二个人装着旧版要升级时，再照真实数据写兼容 —— 不按猜想写。

## Herdr 的硬规矩

Herdr 自带的 Layout 和 Mod 是只读的：每次启动原样覆盖，改过的会被挪成 `<name>-edited`。
所以改内置东西的唯一办法是**克隆到自己的单一 Mod（`mod/`）**，再由静态 Layout（`tendr.json`）通过 `props.view` 指过去；未客制的内置 Mod（现在只有 `changes`）直接留用官方版，不克隆。

## 仓库约定

- **先看 `docs/architecture.md`**：什么放哪里、谁能 import 谁、怎么加面板和 previewer。改了结构就同时改它。
- **单 Mod + 静态导入**：`mod/main.js` 只做 `props.view` 路由。面板在 `mod/features/`，共用工具在 `mod/lib/`，显示文件在 `mod/preview/`；`lib` 不 import 上层。不做动态加载、不写 `layout.json` 宣告、不 patch 别人的 layout。
- **显示文件只走 `mod/preview/`**：面板里不判断文件类型；新类型是加一个 previewer，Files 和 SFTP 同时得到。
- **静态 Layout**：仓库根的 `tendr.json` 直接维护完整布局；`scripts/install.sh` 只负责把 `mod/` 复制到 `~/.config/herdr-app/mods/tendr/`、`tendr.json` 复制到 `~/.config/herdr-app/layouts/tendr.json`，换入前先 `herdr-app check`，失败或中断自动还原，上一版留在 `backups/tendr`（`--previous` 换回）。

## 类型

Mod 是 JavaScript，`main.js` 是 Herdr 写死的入口，运行时没有 bundler/transpiler。类型靠 `// @ts-check` + 仓库根的 `jsconfig.json`，宿主声明是 App 生成物：`types/herdr.d.ts`（22 KB，进仓库——这是 Mod 真正会踩的接口面，版本变化在 diff 里看得见）和 `types/gpui-kit.d.ts`（800 KB 组件注册表，**不进仓库**，装了 App 的机器用 `sh scripts/sync-host-types.sh` 同步，CI 用 `sh scripts/host-types-stub.sh` 生成宽松替身）。检查用 `npx -y -p typescript@5 tsc -p jsconfig.json`，版本要和 CI 一样：全局的 `tsc` 7 会漏报。CI 的替身放行 `gpui-base` 与 `websocket` 的任何 import，元件名写错只有本机查得出来；`gpui-kit` 用到新的导出要手动加进替身。

## 测试

```sh
sh tests/all.sh          # 全部，和 CI 一样，并行跑
sh tests/all.sh HOST     # SFTP 传输也对这台 SSH 主机真的跑
```

- 改了 `mod/lib/hosts.js` 或 `mod/features/sftp/`，要带一台 macOS 主机跑（bsdtar、bash 与 dash 的差别只在那里出现）。
- `tests/tendr.test.cjs` 把所有模块放进同一个作用域：新文件要加进 `bundle` 清单，顶层名字不能重复。
- 测试是单文件 assert 脚本，没有框架。"ok 但没断言" 不算测试。新逻辑至少留一条能跑的检查。
