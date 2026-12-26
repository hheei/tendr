# 架構

Tendr 是一個 Herdr App Mod。Herdr 為每個畫面區塊各載入一份 `mod/main.js`，用 `props.view` 說明要畫哪一個；`main.js` 只負責轉給對應的模組。沒有 bundler，全部靜態 `import`。

```mermaid
flowchart TD
  layout["tendr.json<br/>哪一塊用哪個 view"] --> main["mod/main.js<br/>路由"]
  main --> features["mod/features/<br/>每個面板一個檔或資料夾"]
  main --> preview["mod/preview/<br/>顯示一個檔案"]
  features --> preview
  features --> lib["mod/lib/<br/>共用工具"]
  preview --> lib
```

箭頭就是可以 `import` 的方向：

- `lib/` 不 import `features/`、`preview/`；`preview/` 不 import `features/`。
- 面板之間的引用只有三處：`tabs.js`（其他面板的 overlay key、側欄開關、聊天偵測）、`pane.js`（`chat/` 的偵測結果）、`settings.js`（`chat/config.js`）。其他要共用的東西放 `lib/`。

`tests/tendr.test.cjs` 會檢查前一條。

## 什麼放哪裡

| 位置 | 內容 |
| --- | --- |
| `tendr.json` | 完整的 layout：每一塊的位置和 `view`。對照圖見 [ui-anatomy.md](ui-anatomy.md) |
| `mod/main.js` | `init` / `render` / `close` 三張路由表 |
| `mod/lib/hosts.js` | 主機：跑 shell、讀寫文字檔、SSH 參數、POSIX 路徑。`host` 是 `null`（本機）、Herdr machine 名，或 `~/.ssh/config` 的別名 |
| `mod/lib/launcher.js` | 「Open in <app>」；用哪個 app 只看 Tendr Settings |
| `mod/lib/popup.js` | 所有跟著游標的選單都由這裡開（測試會擋其他寫法） |
| `mod/lib/prefs.js` | Tendr Settings 的值 |
| `mod/preview/` | 顯示一個檔案，見[下一節](#預覽) |
| `mod/features/files.js` | 右側 Files 面板 |
| `mod/features/sftp/` | `index` 面板、`ops` 主機清單與檔案操作、`transfer` 複製引擎、`overlays` 選單、`icons` 圖示與大小 |
| `mod/features/chat/` | `index` 畫面、`session` 連線與生命週期、`actions` 輸入與指令、`backend` moshi-hook 介面、`model` 純狀態運算、`cards` / `minimap` / `overlays` 元件、`config` 設定 |
| `mod/features/skillshare/` | `index` 視窗、`model` 純運算與腳本、`loader` 讀取、`operations` 動作、`jobs` 長時間工作、`channel` 視窗間溝通 |
| `mod/features/{tabs,pane,sidebar,settings}.js` | 分頁列、pane 頂條、側欄、設定視窗與底部列 |

`mod/icons/`、`themes/` 是素材；`types/herdr.d.ts` 是 Herdr 產生的，不要手改。

## 預覽

Files 和 SFTP 都不看檔案類型，只呼叫 `mod/preview/index.js`：

```js
view.preview = openPreview({ host, path, name }, { editable: false }, cx);  // 立刻返回，背景讀取
renderPreview(view.preview);   // 載入中、錯誤、內容都由它畫
closePreview(view.preview);    // 換檔案或關面板時；讀到一半也安全
```

| 檔案 | 作用 |
| --- | --- |
| `index.js` | 介面的型別、`PREVIEWERS` 清單、開啟／顯示／儲存／關閉 |
| `text.js` | 文字與程式碼（目前唯一的 previewer），什麼都接，所以排最後 |
| `dialog.js` | 獨立視窗（`view: "preview"`）：標題列、Cmd/Ctrl+S、Open in。SFTP 用它；別的面板呼叫 `openPreviewDialog(file)` 就有 |
| `error.js` | `PreviewError`：丟出它，使用者會看到裡面的文字 |

Files 直接在面板裡顯示，唯讀；SFTP 開視窗，可編輯。

### 加一種檔案類型

1. 新增 `mod/preview/<類型>.js`，例如 Markdown：

   ```js
   // @ts-check
   import { TextView } from "gpui-base";
   import { readRemoteText } from "../lib/hosts.js";
   import { PreviewError } from "./error.js";

   /** @type {import("./index.js").Previewer} */
   export const markdownPreviewer = {
     id: "markdown",
     matches: (file) => /\.(md|markdown)$/i.test(file.name),
     async open(file) {
       const text = await readRemoteText(file.host, file.path);
       if (text === null) throw new PreviewError("This file is no longer available");
       return {
         render: () => TextView.markdown(`preview-${file.path}`, text).selectable(true),
         release() {},
       };
     },
   };
   ```

2. 在 `index.js` 的 `PREVIEWERS` 裡，加在 `textPreviewer` 前面。
3. 在 `tests/tendr.test.cjs` 的 `bundle` 清單加上檔名，並加一段檢查。

Files、SFTP 都不用改。能編輯的 previewer 另外提供 `dirty` 和 `save()`，視窗的未儲存圓點和 Cmd/Ctrl+S 就會生效；要遵守傳進來的 `editable`。

### 各類型要先知道的事

- **Markdown**：會取代現在的文字編輯，SFTP 就不能直接改 `.md` 了。要先決定是否做「內容／原始碼」切換。
- **圖片**：Herdr 的 `image()` 只讀 `~/.config/herdr-app` 底下的檔案，每個最多 16 MiB。本機檔案可以在那裡放一個連結（從 Herdr 原始碼看到的，還沒實測）；遠端檔案一定要先複製一份過來，預覽關閉時刪掉。
- **其他二進位檔**：`exec` 的輸出是文字，要經過 base64，總共最多 8 MiB。PDF、壓縮檔這類，在檔案所在的主機上跑指令、只取回文字結果比較實際（`runHostShell`）。
- `readRemoteText` 讀文字最多約 400 KB（SSH 主機）或 1 MiB（本機與 Herdr machine），超過會截斷或報錯。

## 加一個面板

1. `mod/features/<名稱>.js`，超過一個檔就用資料夾加 `index.js`，匯出 `init…` / `render…` / `close…`。
2. 在 `mod/main.js` 三張路由表各加一行。
3. 固定在畫面上的，在 `tendr.json` 加一個 block；浮動的，用 `openOverlay({ mod: "tendr", props: { view } })`。
4. 在 `tests/tendr.test.cjs` 的 `bundle` 清單加上檔名。測試把所有模組放進同一個作用域，所以**頂層名稱在整個 `mod/` 不能重複**（`skillshare/` 除外，它有自己的測試）。

## 狀態存在哪裡

| 種類 | 地方 |
| --- | --- |
| 一個面板自己的 | `view` 上的欄位，面板關閉就沒了 |
| 面板之間、下次還要的 | Herdr 的 `shared()` / `setShared()`，key 以 `tendr.` 開頭，常數放在擁有它的模組 |
| 聊天設定 | `~/.config/herdr-app/tendr-chat.json` |

面板關閉後，它未完成的呼叫永遠不會返回；`close()` 要釋放編輯器和計時器。
