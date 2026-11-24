# Herdr App UI 區塊對照與可客製化程度

![Herdr UI Anatomy](ui-anatomy.png)

對應布局定義：[tendr.json](../tendr.json)（衍生自 Herdr 官方 `main` 布局）。底層原始碼符號對照見 [Herdr 源码索引](herdr-source-index.md)。

## 區域總表（依圖中框線顏色）

| 圖中顏色 / 位置 | Layout 節點 ID | 負責的 Mod | 可客製化程度 | 說明與備註 |
| --- | --- | --- | --- | --- |
| **左上角（未框）** | `brand` | `workspace-chrome` | **高（整塊替換）** | 固定高度 `46px`、`window_drag: true`。含 macOS 紅綠燈留白、Herdr Logo、搜尋（`picker`）、側欄摺疊鈕。可改成 `tendr` 接管。 |
| **橘框（左上）** | `spaces` | `spaces` | **高（整塊替換）** | 位於 `sidebar-lists` 上半（`weight: 1`）。列出本機／遠端主機與 Workspace。可 clone 進 `tendr` 改寫，或改高度權重。 |
| **灰框（左中）** | `agents` | `agents` | **高（整塊替換）** | 位於 `sidebar-lists` 下半（`weight: 1`）。列出各 Agent 狀態（Needs you / Done / Working / Idle）。可 clone 改寫排序、樣式、互動。 |
| **白框（左下空位）** | *(自訂新節點位置)* | *(無，可新增)* | **極高（自由插槽）** | 目前是 `agents` 底部留白；在 `sidebar.children` 中（`sidebar-lists` 與 `sidebar-footer` 之間）可直接插入一個新 `block`（如固定 `px` 高度）指向 `tendr`，完全不影響上方列表與下方 Footer。 |
| **左下角（未框）** | `sidebar-footer` | `workspace-chrome` (`props: { footer: true }`) | **高（整塊替換）** | 固定高度 `69px`。含 `Settings` 與 `Add machine`。可替換成 `tendr` 加減按鈕。 |
| **黃框（中上）** | `tabs`（左側 `tab-scroll` 區） | `tendr` (`view: "tabs"`，原 `tabs`) | **高（已由 `tendr` 接管）** | 黃框與綠框**屬於同一個 `tabs` block（高度 `42px`）**。黃框是分頁列（拖曳排序、雙擊改名、右鍵選單、狀態點）。 |
| **綠框（右上）** | `tabs`（右側按鈕區） | `tendr` (`view: "tabs"`，原 `tabs`) | **高（已由 `tendr` 接管）** | 同屬 `tabs` block 內。含 `+`（開 `new-menu`）與右側面板切換鈕（`Files`、`Changes`）。增減自訂面板按鈕直接改 `mod/features/tabs.js`。 |
| **紅框（中央主區）** | `main`（內含 `pane` header） | 終端畫布由 **Herdr 原生渲染**；頂條已由 `tendr` (`view: "pane"`) 接管 | **中（畫布受限、外框與頂條高）** | `content.tab: "active"` 的 PTY 終端區域。**不能**改終端字元繪製，也無法透過 Host API 直接寫入終端（寫字要走 `exec("hc", ["send", ...])`）；**Pane 頂條（`>_ zsh ~` 那行，`height: 30`）** 已改由 `mod/features/pane.js` 接管，hover 時於分割／縮放／關閉鈕左側顯示 VS Code / Zed / Finder 啟動器按鈕。 |
| **藍框（右側面板）** | `panel` → `panel-body` (`stack`) | `files`、`changes`（原生） | **極高（可加頁或替換）** | 預設隱藏（`hidden: true`，寬 `368px`，可拖曳 `280–900px`）。內部是 `stack`：原生的 `files` / `changes` 建議留用官方版；要加自訂右側面板只要在 `panel-body.children` 追加一個 `tendr` block，並在 `tabs.js` 加對應按鈕。 |
| **淺綠框（最底部）** | `status` | `workspace-status`（原生） | **高（需要時可接管）** | 固定高度 `28px`。目前無自訂項目，已還原為官方 `workspace-status`；未來要擴充狀態列時再指向 `tendr`。 |

## 額外可客製化能力（圖中未顯示）

- **浮層（Overlay）**：透過 `openOverlay({ mod: "tendr", kind: "popup" | "dialog" | "window", props })` 可在游標旁、視窗中央或獨立浮動視窗繪製任意 UI（例如啟動器右鍵選單 `launcher-menu`）。
- **整頁／分割窗格 Mod**：透過 `run("tab.new", { mod: "tendr", props })` 或 `run("pane.split", { direction: "right", mod: "tendr", props })` 可在紅框內開出純 Mod 畫面，與終端並排。
- **系統無法直接客製的部分**：終端 PTY 渲染本體、macOS 原生紅綠燈按鈕、以及未開放的底層系統對話框。
