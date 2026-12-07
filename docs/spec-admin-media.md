# SPEC：管理員媒體檔案管理

前置：`docs/spec-media-messages.md`（媒體上傳功能，已實作、未 commit）。

## 1. 現況

- 媒體存放於 `backend/public/media/{user_id}/`，資料表 `media_files`（`id, user_id, type, original_path, preview_path, mime, size_bytes, original_name, created_at`）。
- 一般使用者只能透過 `GET/DELETE /api/media` 管理自己的媒體；被範本引用時刪除回 409。
- 管理員沒有跨使用者的媒體視圖，無法得知磁碟用量、孤兒檔案或缺檔狀況。
- 既有管理 API 慣例：路由 `admin/...`，控制器內以 `getCurrentUser()['role'] === 'admin'` 檢查，非管理員回 403；分頁回應 `{ <list>, total, page, limit, summary }`，`page` 由 query 帶入。
- 管理員模擬登入（impersonate）時 token 屬於被模擬者，`role` 不是 admin，自然無法使用；前端 Sidebar 在 impersonating 時隱藏管理選單。

## 2. 功能需求

1. **總覽統計**：媒體總數、圖片／影片數、總容量、`public/media` 所在磁碟的可用／總空間、各使用者用量排行（筆數、容量）。
2. **列表**：跨所有使用者，可篩選（使用者、類型、上傳日期區間、原始檔名關鍵字、是否被範本引用、檔案狀態）、排序（上傳時間、大小），分頁 20 筆。
3. **詳細資訊**：
   - 基本：id、擁有者（id／帳號／名稱）、類型、MIME、大小、原始檔名、上傳時間、相對路徑、公開網址（原檔＋預覽）。
   - 檔案狀態：原檔、預覽圖是否存在於磁碟、實際檔案大小（與 DB 不一致時標示）。
   - 媒體屬性：圖片寬高；影片寬高、長度（秒）、編碼——即時以 `getimagesize`／`ffprobe` 取得，失敗時欄位為 null，不影響回應。
   - 使用情況：引用此媒體的範本清單（id、名稱）；出現在發送紀錄的次數與最近一次發送時間（比對 `send_logs.template_media_json` 快照中的 `id`）。
4. **管理操作**：
   - 刪除：未被引用直接刪；被範本引用時需 `force=1`，會同時從那些範本的 `media_json` 移除該 id（文字為空且媒體變為空的範本：拒絕 force 刪除並回 409 說明哪個範本）。刪除 DB 列與兩個檔案。
   - 批次刪除：一次最多 100 個 id，逐筆套用上述規則，回傳每筆結果。
   - 重新產生預覽圖：對單一媒體重跑圖片縮圖／ffmpeg 截圖（沿用 `Media.php` 的產生邏輯，請抽成 `MediaService` 或新 Library 共用，不要複製貼上）。
   - 一致性檢查：掃描 `public/media`，回報「DB 有但檔案不存在」與「磁碟有但 DB 沒有（孤兒檔）」清單（含大小、修改時間）。
   - 清除孤兒檔：刪除指定的孤兒檔（只允許 `public/media/` 底下、且確實不在 DB 中的路徑；防目錄穿越）。
5. 所有管理操作會被既有 `ActivityLogFilter` 記錄；刪除時在回應內含被刪檔案資訊以利稽核。
6. 已發送紀錄的媒體快照保留網址；刪除後歷史縮圖會失效，前端需以替代圖示處理載入失敗。

## 3. 後端（kind=claude）

### 3.1 API（皆需 admin，否則 403）

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/admin/media/stats` | 總覽統計 |
| GET | `/api/admin/media` | 列表；query：`page, user_id, type, date_from, date_to, keyword, referenced(1/0), status(ok/missing), sort(created_at/size_bytes), order(asc/desc)` |
| GET | `/api/admin/media/{id}` | 詳細資訊 |
| DELETE | `/api/admin/media/{id}?force=1` | 刪除 |
| POST | `/api/admin/media/batch-delete` | body `{ids:[...], force:bool}` |
| POST | `/api/admin/media/{id}/regenerate-preview` | 重新產生預覽圖 |
| GET | `/api/admin/media/integrity` | 一致性檢查 |
| POST | `/api/admin/media/orphans/delete` | body `{paths:[...]}`（相對路徑，如 `media/3/x.jpg`） |

### 3.2 回應格式（前後端契約）

`MediaObject` 沿用 `spec-media-messages.md` 第 9 節，另加 `user_id`。

`AdminMediaItem` = `MediaObject` + `{ owner: {id, username, name}, template_count: int, file_exists: bool, preview_exists: bool }`

- stats → `{ total_count, image_count, video_count, total_bytes, disk: {free_bytes, total_bytes}, by_user: [{user_id, username, name, count, bytes}] }`（by_user 依 bytes 由大到小，最多 50 筆）
- list → `{ items: [AdminMediaItem], total, page, limit }`
- detail → `AdminMediaItem` + `{ original_path, preview_path, actual_size_bytes: int|null, meta: {width, height, duration_sec, codec}, templates: [{id, name}], send_usage: {count, last_sent_at} }`
- delete → `{ id, success: true, removed_from_templates: [{id, name}], files: [original_path, preview_path] }`；被引用但未 force → 409 `{messages:{error}, templates:[{id,name}]}`
- batch-delete → `{ results: [{id, success, error?: string}] }`
- regenerate-preview → `AdminMediaItem`
- integrity → `{ missing: [{id, user_id, original_path, preview_path, original_exists, preview_exists}], orphans: [{path, size_bytes, modified_at}], scanned_files: int }`
- orphans/delete → `{ results: [{path, success, error?: string}] }`
- 錯誤一律 `{messages:{error:"原因"}}`。

### 3.3 實作要點
- 新控制器 `backend/app/Controllers/Api/AdminMedia.php`，路由寫在 `Routes.php` 的 `admin/media...`（注意 `(:num)` 與 `integrity`、`stats`、`batch-delete`、`orphans/delete` 的順序，避免被吃掉）。
- `template_count`：在列表頁以一次查詢所有範本 `media_json` 後於 PHP 計算，避免 N+1。`referenced` 篩選可在 PHP 層過濾後再分頁（媒體量小時可接受，請於註解標明）。
- `send_usage`：`send_logs.template_media_json LIKE '%"id":{id},%'` 或 `'%"id":{id}}%'` 粗篩後以 json_decode 精確比對。
- ffprobe：`ffprobe -v error -select_streams v:0 -show_entries stream=width,height,codec_name:format=duration -of json`，用 `escapeshellarg`，逾時 10 秒。
- 磁碟空間用 `disk_free_space` / `disk_total_space`。
- 刪檔一律經過 realpath 前綴檢查（沿用 `Media::deleteFile` 的邏輯，抽成共用）。
- 不需要新 migration。

## 4. 前端（kind=gemini）

- 新頁面 `frontend/src/pages/MediaManagement.jsx`，路由 `/media-management`，Sidebar 管理員區塊新增「媒體管理」（lucide-react 的 `Image` 或 `HardDrive` 圖示）。
- 頁面結構：
  1. 頂部統計卡片：總數、圖片／影片、總容量、磁碟可用空間（含使用率條）。
  2. 使用者用量排行（可點擊帶入篩選）。
  3. 篩選列＋列表（縮圖、原始檔名、擁有者、類型、大小、上傳時間、引用範本數、檔案狀態標記），分頁；可勾選批次刪除。
  4. 詳細側欄／Modal：所有詳細欄位、大圖或 `<video controls>` 預覽、引用範本列表、發送使用次數；按鈕：複製公開網址、重新產生預覽圖、刪除（被引用時二次確認並列出會被移除的範本，送 `force=1`）。
  5. 「一致性檢查」分頁：顯示缺檔清單與孤兒檔清單，可勾選孤兒檔批次清除。
- `services/api.js` 新增 `api.adminMedia.*` 對應所有端點。
- 容量以人類可讀格式（KB/MB/GB）顯示；縮圖載入失敗顯示替代圖示（同時套用到既有 `UserSendStats.jsx` 歷史媒體縮圖）。
- 沿用現有元件與樣式，不新增大型套件。

## 5. 素材

不需要新圖片或插圖，使用 lucide-react 既有圖示，**不開 asset session**。

## 6. 驗收
1. 非管理員呼叫任何 `/api/admin/media*` → 403；模擬登入中看不到選單。
2. 統計數字與資料庫、磁碟實際相符。
3. 篩選、排序、分頁正確。
4. 詳細資訊正確顯示圖片寬高、影片長度；ffprobe 失敗不影響頁面。
5. 刪除未引用媒體成功；刪除被引用媒體未 force 回 409，force 後範本中該媒體被移除；會讓範本變空的情況拒絕。
6. 手動刪掉一個檔案、手動放一個孤兒檔，一致性檢查都能抓到；清除孤兒檔只刪該檔，嘗試 `../` 路徑被拒絕。
7. 重新產生預覽圖後預覽檔更新。
