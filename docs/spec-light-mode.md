# SPEC：支援亮色模式

## 1. 現況

- 只有深色主題。`frontend/src/index.css` 的 `:root` 定義 10 個 CSS 變數（`--bg-primary`、`--bg-secondary`、`--bg-tertiary`、`--text-primary`、`--text-secondary`、`--accent-primary`、`--accent-hover`、`--border-color`、`--danger`、`--success`），以及 `.glass` 半透明深色背景。
- 大部分元件用 inline style，除了變數外還有大量寫死的顏色，屬於「深色背景專用」的寫法：
  - 白色半透明疊層：`rgba(255,255,255,0.02~0.1)`（hover、分隔線、卡片底色），在亮色背景上會看不見。
  - 寫死的深色色碼：`#1e293b`、`#0f172a`、`#334155`、`#94a3b8` 等（`SendNotification.jsx`、`MediaDetailModal.jsx`、`MediaManagement.jsx`、`Dashboard.jsx`）。
  - `#fff` 文字（多數在彩色按鈕上，亮色模式仍可保留）。
  - 狀態色淡底：`rgba(239,68,68,0.1)`、`rgba(16,185,129,0.1)`、`rgba(59,130,246,0.1)`、`rgba(245,158,11,0.1)` 等，兩種模式都可用，但文字色需確認對比。
  - 遮罩：`rgba(0,0,0,0.7)` 等 modal 背景，兩種模式都可保留。
- SweetAlert2 彈窗（約 23 處）有些以 inline style／參數設定深色背景。
- 無任何 UI 套件或 CSS 框架；`lucide-react` 圖示顏色多為 `currentColor` 或變數。

## 2. 需求

1. 三種設定：**跟隨系統**（預設，依 `prefers-color-scheme`）、**亮色**、**深色**。
2. 切換入口：Sidebar 底部（使用者資訊附近）放一個主題切換按鈕／選單（`Sun`／`Moon`／`Monitor` 圖示），登入頁、註冊頁右上角也要有。
3. 設定存在 `localStorage`（key：`theme`，值 `system`／`light`／`dark`），重新整理與下次開啟都保留；跟隨系統時，系統切換主題會即時反應。
4. 首次載入不可閃爍：在 `index.html` 的 `<head>` 放一段小 script，React 掛載前就依設定在 `<html>` 加上 `data-theme="light|dark"`。
5. 所有頁面、彈窗（含 SweetAlert2）、表單、表格、標籤、圖表元素在亮色模式下都清楚可讀（文字對比至少 WCAG AA 4.5:1）。
6. 深色模式的外觀維持現狀，不可改變。

## 3. 設計

### 3.1 色彩 token（`index.css`）
- `:root, [data-theme="dark"]` 保留現有值，並新增語意 token：
  - `--surface-hover`（原 `rgba(255,255,255,0.05)` 類）、`--surface-subtle`（原 `0.02~0.03`）、`--surface-muted`（原 `0.06~0.1`）、`--divider`（原 `rgba(255,255,255,0.05)` 的分隔線）
  - `--glass-bg`、`--glass-border`
  - `--warning: #f59e0b`
  - `--overlay`（modal 遮罩）
  - `--input-bg`（目前輸入框用 `--bg-secondary`）
  - `--shadow`
- `[data-theme="light"]`：
  - `--bg-primary: #f8fafc`、`--bg-secondary: #ffffff`、`--bg-tertiary: #e2e8f0`
  - `--text-primary: #0f172a`、`--text-secondary: #475569`
  - `--border-color: #e2e8f0`
  - `--accent-primary: #2563eb`、`--accent-hover: #1d4ed8`
  - `--danger: #dc2626`、`--success: #059669`、`--warning: #d97706`（亮底上文字對比較好）
  - `--surface-*` 改為 `rgba(15,23,42,0.03~0.08)`；`--glass-bg: rgba(255,255,255,0.8)`；`--glass-border: rgba(15,23,42,0.08)`
- `color-scheme: light`／`dark` 隨主題設定（讓原生捲軸、日期選擇器、checkbox 跟著變）。

### 3.2 主題狀態
- 新增 `frontend/src/context/ThemeContext.jsx`：提供 `theme`（使用者設定）、`resolvedTheme`（實際套用的 light/dark）、`setTheme`；負責寫 `localStorage`、設定 `<html data-theme>`、監聽 `matchMedia('(prefers-color-scheme: dark)')`。
- 在 `main.jsx` 或 `App.jsx` 以 `ThemeProvider` 包住整個 App。
- 新增 `frontend/src/components/ThemeToggle.jsx`。

### 3.3 元件改寫原則
- 把寫死的顏色改為變數（白色半透明 → `--surface-*`／`--divider`；深色色碼 → `--bg-*`／`--text-*`；`#f59e0b` → `--warning`）。
- 狀態色淡底（`rgba(...,0.1)` 系列）可保留，但其上的文字改用對應變數（`--danger` 等）以確保亮色模式對比。
- 彩色實心按鈕上的 `#fff` 文字保留。
- SweetAlert2：新增 `frontend/src/utils/swal.js` 匯出依目前主題設定 `background`／`color` 的共用預設（`Swal.mixin`），各頁改用它；不要在每個呼叫處各寫一次。

### 3.4 範圍
- 全部 `frontend/src/pages/*.jsx`、`frontend/src/components/**/*.jsx`、`index.css`、`index.html`、`main.jsx`／`App.jsx`。
- 不需要後端（偏好只存瀏覽器）；不需要新圖片素材。

## 4. 執行順序

媒體預覽功能已於 `4b67d87` 上線（新增 `MediaPreviewModal.jsx`），本功能在其之上進行，`MediaPreviewModal.jsx` 也要納入改寫範圍。

## 5. 驗收

1. 三種設定可切換並保留；跟隨系統時切換 OS 主題會即時反應；首次載入沒有閃爍。
2. 逐頁檢查（登入、註冊、儀表板、範本、客戶、發送、LINE 使用者、個人設定、使用者管理、發送統計、重複發送攔截、操作紀錄、Webhook 記錄、Log API Token、媒體管理、申請審核、邀請使用者）與各彈窗：亮色模式下沒有看不見的文字、分隔線、hover 效果。
3. 深色模式與改版前外觀一致。
4. `npm run build` 成功；改動檔不新增 lint 錯誤。
5. 實際用瀏覽器（Playwright）截圖：每頁亮色／深色各一張供審查。
