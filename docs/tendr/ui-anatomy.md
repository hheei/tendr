# Herdr App UI 區塊對照與可客製化程度

![Herdr UI Anatomy](ui-anatomy.png)

圖是 Herdr 原版的 `main` 布局，用來認位置；下表是 [tendr.json](../../defaults/layouts/tendr.json) 現在的內容。程式在哪裡見 [架構](architecture.md)，底層原始碼見 [Herdr 源码索引](herdr-source-index.md)。

## 區域總表（依圖中框線顏色）

| 圖中位置 | Layout 節點 | 現在是什麼 | 限制與備註 |
| --- | --- | --- | --- |
| 左上角（未框） | `brand`（高 `40`） | `tendr` `view: "sidebar-top"` | 含 macOS 紅綠燈的留白 |
| 橘框、灰框、白框 | `sidebar-body` | `tendr` `view: "sidebar"` | 三個分頁：Hosts（主機與 Space）、Files、Changes。原版是 Spaces 和 Agents 兩個 block |
| 左下角（未框） | 同上 | 同上 | 左邊 Add host、Skills，右邊 Settings |
| 黃框、綠框（上） | `tabs`（高 `40`） | `tendr` `view: "tabs"` | 右端只有 Sftp |
| 紅框（中央） | `main-surface` → `main` | 終端由 **Herdr 原生渲染**，頂條是 `tendr` `view: "pane"` | 不能改終端字元的繪製；寫字要走 `exec("hc", ["send", …])` |
| 紅框的另一頁 | `main-surface` → `chat-surface` | `tendr` `view: "chat"` | 和 `main` 疊在一起，切換顯示 |
| 藍框（右側面板） | `panel` | `tendr` `view: "viewer"` | 寬 `480`。只在開著檔案或 diff 時出現 |
| 淺綠框（底部） | `footer`（高 `28`） | `tendr` `view: "footer"` | 主機、資料夾、分支、指令提示 |

## 額外可客製化能力（圖中未顯示）

- **浮層（Overlay）**：透過 `openOverlay({ mod: "tendr", kind: "popup" | "dialog" | "window", props })` 可在游標旁、視窗中央或獨立浮動視窗繪製任意 UI（例如啟動器右鍵選單 `launcher-menu`）。
- **整頁／分割窗格 Mod**：透過 `run("tab.new", { mod: "tendr", props })` 或 `run("pane.split", { direction: "right", mod: "tendr", props })` 可在紅框內開出純 Mod 畫面，與終端並排。
- **系統無法直接客製的部分**：終端 PTY 渲染本體、macOS 原生紅綠燈按鈕、以及未開放的底層系統對話框。
