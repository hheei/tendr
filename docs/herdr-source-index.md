# Herdr 源码索引

`vendor/herdr-core` 与 `vendor/herdr-app` 的文件与符号索引。要确认某个 Mod Host API 是否存在、动作名称与参数、`props` 注入规则、Layout / Overlay 渲染机制，或 `hc` 如何向 PTY 写字节时，先查这里定位源码，不要猜。

> 画面区块与 Layout 节点对应关系另见 [UI 區塊對照](ui-anatomy.md)。

## 本地参考源码（不入 Git）

`vendor/` 已被 `.gitignore` 忽略，缺了直接拉取：

```sh
ls vendor            # herdr-core  herdr-app
git clone --recurse-submodules https://github.com/herdrdev/herdr-core.git vendor/herdr-core
git clone --recurse-submodules https://github.com/herdrdev/herdr-app.git vendor/herdr-app
```

**索引只写「文件 + 符号名」，不写行号**（`git -C vendor/<name> pull` 后行号会变，符号名稳定）：

```sh
rg -n 'async fn terminal_send' vendor/herdr-core
rg -n '\.function\("openOverlay"' vendor/herdr-app
```

## 先决定翻哪个库

| 问题 | 库 |
|---|---|
| 往终端输入、PTY、帧协议、attach、远程机器、事件流 | `vendor/herdr-core` |
| Mod Host API、动作与参数、Layout 树、Pane Header、`props`、Overlay、主题、快捷键 | `vendor/herdr-app` |

分工：**app 决定「你看到什么」，core 决定「跑什么」**。Mod 运行在 app 内，能调的能力就是 `vendor/herdr-app/src/mods.rs` 里注册的 JS 函数；app 没提供的终端写入等能力，需通过 `exec("hc", ...)` 走 core。

## herdr-app（`herdr-gpui`）

源码位于 `vendor/herdr-app/src/`。两个大文件：`window.rs`（渲染 + 动作执行）与 `terminal.rs`（终端视图），优先用 `rg` 搜符号。

| 想知道 | 文件 | 符号 |
|---|---|---|
| **所有动作清单与参数**（键位、菜单、`herdr-app do`、`run()` 共用） | `src/commands.rs` | `COMMANDS`、`find`、`validate_args`、`cmd` |
| **Mod 能调哪些 JS 函数** | `src/mods.rs` | `.function("…")`（`run`、`openOverlay`、`closeOverlay`、`notify`、`props`、`shared`、`setShared`、`layout`、`layouts`、`terminals`、`panes`、`spaces`、`agents`、`machines`、`theme`、`settings`、`playSound`、`appHome`、`commands`、`keys`、`exec` …） |
| **单 Mod 多视图（`props` 隔离与独立 `localStorage`）** | `src/mods.rs` | `Instance`、按 `props` 哈希生成存储文件 |
| `run("…")` 的参数校验 | `src/mods.rs` | `.function("run")` → `crate::commands::find` / `validate_args` |
| 内置 Mod 只读覆盖机制（改过的会被挪成 `-edited`） | `src/mods.rs` | `sync_defaults`、`edited_name`、`untouched`、`as_shipped`、`clone_mod` |
| Mod 目录扫描与合法名检查 | `src/mods.rs` | `scan`、`scan_dir`、`kinds`、`valid_name` |
| Layout 树与外观字段 | `src/layout.rs` | `Node`、`Content`、`Kind`、`Look`、`Size`、`Float`、`Header`、`PaneFrame`、`ThemeChoice` |
| **Pane Header / Float 的 `props` 自动注入** | `src/window.rs` | `pane_header_mod`（注入 `pane`、`terminal`）、`float_mod`（注入 `float`） |
| Overlay 窗口渲染与覆盖范围 | `src/window.rs`、`src/window/floats.rs` | `overlay_layout`、`overlay_terminal_block`、`mod_overlay`、`floats::Reveal`、`Floating` |
| 动作真正执行处（`terminal.*`、`pane.*`、`layout.*` …） | `src/window.rs` | `impl AppWindow` 内的动作 `match`（搜 `"terminal.show"`、`"pane.split"`） |
| 终端粘贴 / 剪贴板输入 | `src/terminal.rs` | `paste`、`paste_image`、`vt.paste_bytes` |
| 与 core 的客户端（RPC、事件流、版本校验） | `src/hc.rs` | `Core`、`Stream`、`EventLines`、`check`、`core_min` |
| 设置 / 快捷键 / 程序识别表 | `src/settings.rs`、`src/keys.rs`、`src/programs.rs` | `Settings`、`Sounds`、`Appearance`、`OptionAsAlt` |
| 官方内置 Mod 参考实现 | `defaults/mods/` | `tabs`、`pane`、`workspace-status`、`workspace-chrome`、`files`、`changes`、`spaces`、`agents`、`menu`、`picker` … |
| 宿主类型声明（`types/herdr.d.ts` 来源） | `defaults/herdr.d.ts` | Mod 真实接口面 |
| 上游 Mod 开发与契约文档 | `defaults/AGENTS.md` | 动作、设置、Mod 生命周期与 Layout 契约 |

## herdr-core（`hc`）

源码位于 `vendor/herdr-core/crates/herdr-core/src/`：

| 想知道 | 文件 | 符号 |
|---|---|---|
| CLI 子命令与参数 | `cli.rs` | `enum Cmd`、`command_names`、`main` |
| JSON-RPC 方法实现 | `api.rs` | `terminal_send`、`terminal_keys`、`terminal_interrupt`、`terminal_attach`、`terminal_read`、`terminal_put`、`machine_exec`、`events_subscribe` |
| 参数 / 返回结构体定义 | `api/types.rs` | `SendParams`、`KeysParams`、`AttachParams`、`AttachResult`、`ReadParams`、`WaitParams`、`ListResult` |
| **往终端写字**（等待空闲、`--force`、`--if idle`） | `input.rs` | `impl Core` 中的 `async fn send`、`send_message`、`Gate`、`enum Step` |
| 终端注册表与地址格式（如 `t7`） | `terminals.rs` | `Terminal`、`Registry`、`address`、`parse_id`、`id_shaped` |
| 进程持有与 PTY 字节写入 | `runtime.rs` | `Core`、`Link`、`Link::input`、`Link::send` |
| 帧协议（HEADER / kind / INPUT） | `wire.rs` | `encode`、`decode_header`、`read_frame`、`Conn` |
| 交互式客户端（`hc attach`） | `attach.rs` | `run`、`find_detach`、`take_replies` |
| 常驻 holder 进程与重连 | `holder.rs` | `run`、`Holder` |
| 终端保活 / 恢复（`--keep`） | `kept.rs` | `impl Terminal`、`impl Core` |
| 远程机器（SSH、`machine/t7`） | `machines.rs`、`remote.rs` | `Machine`、`Reach`、`MachineView`、`Line` |
| 一次性命令执行（`hc exec`） | `exec.rs` | `run`、`timeout`、`Slot` |
| 事件流（`hc events`） | `events.rs` | `Events`、`Filter`、`Sink`、`notification` |
| 屏幕 / 历史读取 | `viewers.rs`、`stitch.rs`、`attach.rs` | `Display`、`Viewer` |
| 机器可读 RPC 契约 | `vendor/herdr-core/schema/hc.openrpc.json` | — |

## 高频问题直达

| 问题 | 去哪看 |
|---|---|
| 单一 Mod 如何承接多个 Layout 区块？ | `vendor/herdr-app/src/mods.rs` 的 `Instance`：同一 Mod 搭配不同 `props` 会作为独立实例加载并隔离 `localStorage` |
| Pane Header 怎么拿到自己的 `pane` 与 `cwd`？ | `vendor/herdr-app/src/window.rs` 的 `pane_header_mod` 会把 `pane`、`terminal` 合并进 `props`，再用 `panes().find(p => p.pane === props()?.pane)` |
| Mod 能不能往终端发消息？ | `vendor/herdr-app/src/mods.rs` 没有写入 API；需走 `exec("hc", ["send", ...])`，实现在 `vendor/herdr-core/crates/herdr-core/src/input.rs` 的 `async fn send` |
| `terminal.paste` 为什么不能代发文本？ | `vendor/herdr-app/src/terminal.rs` 的 `paste` 只读系统剪贴板 → `vt.paste_bytes`；Mod 没有写剪贴板 API |
| 某个动作的参数与是否必填？ | `vendor/herdr-app/src/commands.rs` 的 `COMMANDS` |
| `openOverlay` 支持哪些字段？ | `vendor/herdr-app/src/mods.rs` 的 `.function("openOverlay")` + `src/window.rs` 的 `overlay_layout` |
| Layout 节点支持哪些字段？ | `vendor/herdr-app/src/layout.rs` 的 `Node` / `Look` / `Content` |
| `hc send` 为什么默认会等空闲再输入？ | `vendor/herdr-core/crates/herdr-core/src/input.rs` 的 `Gate` / `Step` |

## 查阅顺序与维护

1. 先看上游自带文档：`vendor/herdr-app/defaults/AGENTS.md`、`vendor/herdr-core/skills/herdr-core/SKILL.md`（以及各库内的 `src/SKILL.md`）。
2. 再用 `rg` 直接查源码符号。
3. `vendor/` 更新后，只校验关键符号是否改名或迁移，**不要补行号**：

```sh
rg -c 'async fn send' vendor/herdr-core/crates/herdr-core/src/input.rs
rg -c 'COMMANDS' vendor/herdr-app/src/commands.rs
rg -c 'pane_header_mod' vendor/herdr-app/src/window.rs
```
