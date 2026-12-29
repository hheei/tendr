# 架構

`plugins/` 是 Tendr 內置的唯一一個 Mod（在 app 裡叫 `tendr`），每個功能一個檔或資料夾。編譯時由 `build.rs` 放進程式，啟動時寫到 `~/.config/tendr/mods/tendr`。App 為每個畫面區塊各載入一份 `plugins/main.js`，用 `props.view` 說明要畫哪一個；`main.js` 只負責轉給對應的模組。沒有 bundler，全部靜態 `import`。

```mermaid
flowchart TD
  layout["tendr.json<br/>哪一塊用哪個 view"] --> main["plugins/main.js<br/>路由"]
  main --> features["plugins/&lt;名稱&gt;<br/>每個面板一個檔或資料夾"]
  main --> preview["plugins/preview/<br/>顯示一個檔案"]
  features --> preview
  features --> lib["plugins/lib/<br/>共用工具"]
  preview --> lib
```

箭頭就是可以 `import` 的方向：

- `lib/` 不 import 上層；`preview/` 只 import `lib/` 和 `vendor/`。
- 面板之間的引用只有三處：`tabs.js`（其他面板的 overlay key、側欄開關、聊天偵測）、`pane.js`（`chat/` 的偵測結果）、`settings/pages.js`（`chat/config.js`）。其他要共用的東西放 `lib/`。

`tests/plugins/tendr.test.cjs` 會檢查前一條。

## 什麼放哪裡

| 位置 | 內容 |
| --- | --- |
| `defaults/layouts/tendr.json` | 完整的 layout：每一塊的位置和 `view`。對照圖見 [ui-anatomy.md](ui-anatomy.md) |
| `plugins/main.js` | `init` / `render` / `close` 三張路由表 |
| `plugins/lib/ui.js` | 所有按鈕、列、選單、分頁、輸入框、標籤、視窗框，見[外觀](#外觀) |
| `plugins/lib/hosts.js` | 主機：跑 shell、讀寫文字檔、SSH 參數、POSIX 路徑。`host` 是 `null`（本機）、Herdr machine 名，或 `~/.ssh/config` 的別名 |
| `plugins/lib/launcher.js` | 「Open in <app>」；用哪個 app 只看 Settings → Tendr；結構檔預設用 OVITO，右鍵可選回設定的 app |
| `plugins/lib/popup.js` | 所有跟著游標的選單都由這裡開（測試會擋其他寫法） |
| `plugins/lib/prefs.js` | Settings → Tendr 的值 |
| `plugins/lib/ovito.js` | 「Open in OVITO」：哪些檔名、怎樣開。遠端檔案給它 `sftp://` 網址，由 OVITO 自己讀 |
| `plugins/preview/` | 顯示一個檔案，見[下一節](#預覽) |
| `plugins/sidebar.js` | 側欄的框架：搜尋、分頁、底下的按鈕。三個分頁是它建立的物件，只在顯示時才讀取 |
| `plugins/spaces.js` | Spaces 分頁：主機 → space 的名字（小字）→ 每個分頁一行：圖標、程式、路徑（agent 則是它在做的事）；主機之間只留空，不畫線。主機資料、摺疊、重新連接和選單繼承 Herdr 的 Spaces，畫面自己畫；主機和 space 可拖動排序，快捷鍵跟著順序 |
| `plugins/files.js` | Files 分頁 |
| `plugins/host-icon.js` | 主機圖標：右鍵 › Change icon 的小框（圖標、emoji、圖片、顏色）。選擇存在 `tendr.hostIcons`，圖片複製到設定資料夾的 `host-icons/`；畫圖標的 `hostIcon`（Spaces 和 SFTP 共用）和可選的圖標在 `lib/host-icons.js`，檔案在 `icons/host/`（Lucide） |
| `plugins/changes.js` | Changes：`ChangesList`（分頁）和 `Diff`（右側），都繼承 Herdr 的 Changes，只重畫。`build.rs` 把 Herdr 的 `changes` 和 `spaces` 複製成 `herdr-changes.js`、`herdr-spaces.js` |
| `plugins/viewer.js` | 右側面板：顯示側欄選的檔案或 diff |
| `plugins/lib/opened.js` | 每個 Space 開著什麼；側欄寫、`viewer.js` 讀，`tabs.js` 按它顯示或隱藏 `panel` |
| `plugins/lib/folder.js` | 目前終端所在的資料夾 |
| `plugins/sftp/` | `index` 面板、`pointer` 選取與拖動（按下的位置和方向決定是框選還是拖動，見 `press`）、`ops` 主機清單與檔案操作、`transfer` 複製引擎、`overlays` 選單、`icons` 檔名顏色與大小。右邊上次的主機和資料夾記在 `tendr.sftpRight` |
| `plugins/chat/` | `index` 畫面、`session` 連線與生命週期、`actions` 輸入與指令、`backend` moshi-hook 介面、`model` 純狀態運算、`cards` / `minimap` / `overlays` 元件、`config` 設定 |
| `plugins/skillshare/` | `index` 視窗、`model` 純運算與腳本、`loader` 讀取、`operations` 動作、`jobs` 長時間工作、`channel` 視窗間溝通 |
| `plugins/{tabs,pane,footer}.js` | 分頁列、pane 頂條、底部列 |
| `plugins/settings/` | Settings 視窗：`window.js` 繼承 Herdr 的 Settings（外觀、分頁、搜尋），`pages.js` 是各頁內容。`build.rs` 把 Herdr 的 `main.js` 改名 `herdr.js`，連同這個資料夾、`lib/prefs.js`、`chat/config.js` 放進 `frame/settings/`，所以只能再 import 這兩個檔 |

`plugins/icons/`、`themes/` 是素材（`themes/` 的每個檔都會內置）；`plugins/vendor/` 是別人的程式碼，由 `scripts/tendr-3dmol` 產生，不要手改。

## 預覽

Files 和 SFTP 都不看檔案類型，只呼叫 `plugins/preview/index.js`：

```js
view.preview = openPreview({ host, path, name }, { editable: false }, cx);  // 立刻返回，背景讀取
renderPreview(view.preview);   // 載入中、錯誤、內容都由它畫
closePreview(view.preview);    // 換檔案或關面板時；讀到一半也安全
```

| 檔案 | 作用 |
| --- | --- |
| `index.js` | 介面的型別、`PREVIEWERS` 清單、開啟／顯示／儲存／關閉 |
| `media.js` | 圖片、影片、PDF。不自己解碼，見[下面](#圖片與影片借什麼來顯示) |
| `structure.js` | 原子結構：讀檔、樣式、視圖選單、軌跡拖動條，見[下面](#原子結構) |
| `structure-model.js` | 上面用的純運算：認格式、切開每一步、讀成同一種 `Model`、變成球和棒 |
| `elements.js` | OVITO 預設的元素顏色與半徑（由官方 Python 套件 3.18 的 `ParticleType.load_defaults()` 讀出） |
| `scratch.js` | 顯示期間要用的暫存檔名，關閉就刪 |
| `text.js` | 文字與程式碼，什麼都接，所以排最後 |
| `dialog.js` | 獨立視窗（`view: "preview"`）：標題列、Cmd/Ctrl+S、Open in。SFTP 用它；別的面板呼叫 `openPreviewDialog(file)` 就有 |
| `error.js` | `PreviewError`：丟出它，使用者會看到裡面的文字 |

Files 在右側面板顯示，唯讀；SFTP 開視窗，可編輯。

### 加一種檔案類型

1. 新增 `plugins/preview/<類型>.js`，例如 Markdown：

   ```js
   // @ts-check
   import { TextView } from "gpui-base";
   import { readTextHead } from "../lib/hosts.js";
   import { PreviewError } from "./error.js";

   /** @type {import("./index.js").Previewer} */
   export const markdownPreviewer = {
     id: "markdown",
     matches: (file) => /\.(md|markdown)$/i.test(file.name),
     async open(file) {
       const text = await readTextHead(file.host, file.path, 400_000);
       if (text === null) throw new PreviewError("This file is no longer available");
       return {
         render: () => TextView.markdown(`preview-${file.path}`, text).selectable(true),
       };
     },
   };
   ```

2. 在 `index.js` 的 `PREVIEWERS` 裡，加在 `textPreviewer` 前面。
3. 在 `tests/plugins/tendr.test.cjs` 的 `bundle` 清單加上檔名，並加一段檢查。

Files、SFTP 都不用改。`open` 若做了要釋放的東西（編輯器、暫存檔），做的時候就交給 `onClose(() => …)`；讀到一半就關掉也會執行。能編輯的 previewer 另外提供 `dirty` 和 `save()`，視窗的未儲存圓點和 Cmd/Ctrl+S 就會生效；要遵守傳進來的 `editable`。

檔案本身就是文字的類型，加上 `label` 和 `hasSource: () => true`，上方就會有一個按鈕，寫著現在顯示的是 `Text` 還是 `<label>`，按一下換成另一個；`open` 失敗時會自動改為顯示文字，是使用者按的就說明原因。`startsAsSource` 決定一開始顯示哪個：結構檔先顯示文字，SVG 先顯示圖片。有未儲存的修改時不能切換。

### 原子結構

- 讀檔用 3Dmol.js 的 parser（`plugins/vendor/3dmol-parsers.js`），鍵結也是它算的。它的幾個錯處在 `structure-model.js` 修正：POSCAR 的斜晶格是轉置的、extxyz 的 `Properties` 不看、XYZ 用原子序代替元素符號時認不得（`symbolOf`）、CIF 對稱會產生重複原子。
- 畫面由 `Scene3D` 畫（`src/scene3d.rs`，從 `gpui-component` import）：Mod 只給球、棒、線（`sceneOf`），它不知道甚麼是原子。轉動、平移、縮放、雙擊、座標軸都在它裡面，不經過 JS；只有離開有名字的視圖時才通知一次（`on_leave_view`）。用完要 `release()`。
- 樣式在 `STYLES`，使用者選的存在 `structureStyle`，預設是 OVITO 的整顆球（`spheres`）。鍵結佔讀檔時間約九成，所以選了球棒才算（`readModel` 的 `withBonds`）；`go` 比對 `looks`（步、樣式、主題）決定要不要重來。`cx.spawn` 會同步執行到第一個 `await`，所以從 `render` 叫 `go` 時要先 `sleep` 再讀，否則算在 render 的 50 ms 內而被中斷。
- 左上選視圖（名稱同 OVITO），選了仍可自由轉動，轉動後名稱變回 Ortho。樣式選單只在上方的 `3D` 按鈕按右鍵打開（previewer 的 `menu`）。
- 定位是快速看一眼，認真看用 OVITO。試過用 GPUI＋GPU 寫獨立視窗（`projects/lattice`，10 萬原子每秒 60 張），太重，使用者決定不做；`Scene3D` 取代了它需要的那一小部分。不要在這裡加大功能。
- 上限：5000 個原子（`MOST_ATOMS`，限制來自 JS 讀檔的時間，不是畫圖）、8 MB 文字（cube 只讀前 512 KiB，原子在最前面）。更長的 XYZ 與 LAMMPS 軌跡只有前面的步，步數後面有 `+`。
- 加一種格式：在 `structure-model.js` 的 `STRUCTURES` 加一行；3Dmol 有但沒有打包的，改 `scripts/tendr-3dmol`。檢查放 `tests/plugins/structure.test.mjs`。

### Scene3D 怎樣畫

GPUI 只有平面圖形，圖片還會對齊到整個像素。所以 `vendor/` 加了一個小接口 `Window::paint_custom`（標記 `TENDR`）：給出 GPUI 的裝置，先畫在自己的紋理，再在視窗的同一個 pass 貼上。只有 `src/scene3d/` 用它。

| 檔案 | 作用 |
| --- | --- |
| `src/scene3d.rs` | 對 Mod 的介面、鏡頭、滑鼠、座標軸、測試 |
| `src/scene3d/scene.wgsl` | 唯一的 shader：每顆球、每條棒是一個方塊，逐像素算出表面和深度 |
| `src/scene3d/wgpu.rs`、`metal.rs` | Linux、macOS 各自的緩衝與 pass；Metal 的 shader 由 `build.rs` 用 naga 從 WGSL 轉出 |
| `vendor/gpui-pre-wgpu`、`gpui-pre-apple` 的 `custom_pass.rs` | 接口本身 |

- 光照用 OVITO 的公式，不要自己另創，也不按遠近淡化（試過，使用者不要）：顏色 ×（0.4 + 0.6 n），n 是表面朝向觀看者的程度，再加白色高光 0.25 r⁶（`lit`）。
- 4 倍抗鋸齒，邊緣由 `sample_mask` 決定。畫面沒變就不重畫 3D，只貼上次的紋理。
- 轉動像 OVITO：z 軸不會向左右傾斜，到正上方或正下方就停（`turned`）。鏡頭只在第一次 `set` 時定位，軌跡才不會跳。縮放以畫面中心為準，與滑鼠位置無關。雙擊球以它為中心（畫面不動），雙擊空白處或 Reset 取消。
- 型別寫在 `api/scene3d.d.ts`，和 `scene3d.rs` 的宣告一起改；`api/gpui-kit.d.ts` 是上游的，有測試鎖定。
- Windows 沒有實作，畫面留空。

### 圖片與影片借什麼來顯示

| 類型 | 由誰處理 | 顯示什麼 |
| --- | --- | --- |
| PNG、JPG、GIF、WebP、BMP、ICO、TIFF、SVG | Herdr 內建 | GIF 與 WebP 會動；最多 16 MiB。本機是原圖，遠端見下 |
| MP4、MOV、MKV、WebM、AVI 等 | 檔案所在主機的 `ffmpeg` | 第一格（JPEG），不播放；不用下載整部影片 |
| HEIC、AVIF、PSD、PDF | macOS 的 Quick Look（`qlmanage`） | 一張圖；PDF 只有第一頁。App 在 Linux 上時不處理 |

- 遠端圖片超過 1 MiB 時，先在那台用 `ffmpeg` 縮到最長邊 1600 像素的 WebP 再傳（透明與動畫都保留）。那台沒有 `ffmpeg`、`ffmpeg` 沒有 WebP（Homebrew 的就沒有）或讀不了那張圖（會動的 WebP），就傳原檔。
- 要多支援一種格式，通常只是在 `media.js` 的 `VIDEO` 或 `QUICK_LOOK` 加副檔名。Quick Look 畫不出來時會一直不返回，所以有 10 秒期限。
- Herdr 沒有影片或網頁元件，面板裡不能真的播放（聲音、拖進度）。
- Herdr 只畫自己資料夾裡的檔案，所以顯示期間放在 `~/.config/tendr/layouts/.tendr-preview`：本機檔案是連結，遠端是複本，關閉就刪。一定要在 `layouts/` 下：Herdr 看到那裡的檔案消失，才會釋放解碼後的圖。
- 邊長超過 16384 像素的圖，顯示卡放不下，會是空白。

### 其他類型要先知道的事

- **Markdown**：會取代現在的文字編輯，SFTP 就不能直接改 `.md` 了。給它 `hasSource`，就能切到文字來改，SVG 就是這樣。
- **壓縮檔、試算表這類**：在檔案所在的主機上跑指令，只取回文字結果（`runHostShell`）。`exec` 的輸出是文字，最多 8 MiB；二進位內容用 `runToFile` 寫到檔案。
- 文字用 `readTextHead` 讀，只讀開頭，檔案多大都行。文字 previewer 顯示前 40 萬字，更長的會截斷並唯讀。
- `window()` 在視窗剛建立時是 `null`。

## 加一個面板

1. `plugins/<名稱>.js`，超過一個檔就用資料夾加 `index.js`，匯出 `init…` / `render…` / `close…`。
2. 在 `plugins/main.js` 三張路由表各加一行。
3. 固定在畫面上的，在 `defaults/layouts/tendr.json` 加一個 block；浮動的，用 `openOverlay({ mod: "tendr", props: { view } })`。
4. 在 `tests/plugins/tendr.test.cjs` 的 `bundle` 清單加上檔名。測試把所有模組放進同一個作用域，所以**頂層名稱在整個 `plugins/` 不能重複**（`skillshare/` 除外，它有自己的測試）。

## 外觀

所有畫面都用 `plugins/lib/ui.js` 的元件，不要在面板裡另外造。圓角只有 `RADIUS` 的四種，字級只有 `TEXT` 的四種：

| | 用在 |
| --- | --- |
| `mark` 4 | 標籤、勾選框 |
| `control` 7 | 按鈕、列、輸入框 |
| `card` 10 | 卡片、選單 |
| `window` 11 | 浮動視窗 |

| 要做的 | 用 |
| --- | --- |
| 主機 | `hostIcon` 加 `hostLabel`；本機一律叫 `Local` |
| 按鈕 | `button`（`primary` 每個畫面最多一個、`secondary`、`quiet`）、`iconButton` |
| 清單的一行 | `row`；選中和滑過的底色由它決定 |
| 右鍵選單 | `menu`、`menuRow`、`menuLine`，高度用 `menuHeight` |
| 幾選一 | `segments` |
| 輸入 | `field`、`checkbox` |
| 狀態 | `dot`、`spinner`、`statusMark`、`tag` |
| 浮動視窗 | `windowFrame`、`windowBar`；小框用 `floating` |

彈出的都是同一種樣子（選單、指令面板、Go to、改名、確認）：外框由 app 畫（`src/brand.rs` 的 `popup`：淡淡的亮線 `popup_edge`、外圍一圈細黑線、陰影；小框圓角和窗格相同，視窗大一些），外掛不自己畫，選中那行 `picked`，搜尋和改名是一格填色、沒有邊框的輸入欄。兩個顏色由 `src/brand.rs` 的 `popup_colors` 從主題算出；Herdr 自己的彈窗只改了樣式值。

顏色一律來自 `theme()`，半透明用 `tint`。`tests/plugins/all.sh` 的 `look` 會擋下寫死的圓角、字級和另造的輸入框。Settings 例外：它繼承 Herdr 的視窗，沿用 Herdr 的元件。

## 狀態存在哪裡

| 種類 | 地方 |
| --- | --- |
| 一個面板自己的 | `view` 上的欄位，面板關閉就沒了 |
| 面板之間、下次還要的 | Herdr 的 `shared()` / `setShared()`，key 以 `tendr.` 開頭，常數放在擁有它的模組 |
| 聊天設定 | `~/.config/tendr/tendr-chat.json` |

面板關閉後，它未完成的呼叫永遠不會返回；`close()` 要釋放編輯器和計時器。
