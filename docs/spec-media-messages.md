# SPEC：通知支援圖片／影片

## 1. 現況分析

| 區塊 | 位置 | 現況 |
|---|---|---|
| 發送 API | `backend/app/Controllers/Api/Notifications.php` `sendLineMessage()` | 呼叫 LINE `v2/bot/message/push`，`messages` 只有一則 `{type:"text"}` |
| 範本 | `templates` 表（`name`, `content` TEXT, `variables` JSON） | 只存文字 |
| 去重 | `doSend()` 以 `messages.content` 比對「同客戶當日同內容」 | 只看文字 |
| 紀錄 | `messages`、`send_logs`、`send_log_recipients` | 只存文字 |
| 前端 | `frontend/src/pages/Templates.jsx`、`SendNotification.jsx` | 只有文字 textarea 與文字預覽 |
| 上傳／靜態檔 | `backend/writable/uploads`（無公開路徑） | 沒有上傳 API，也沒有公開的媒體網址 |
| 大小限制 | `docker/nginx/proxy.conf`、`backend.conf` 沒有設 `client_max_body_size`（預設 1MB）；`docker/php/Dockerfile` 沒有調整 `upload_max_filesize`（2M）／`post_max_size`（8M） | 傳不了影片 |

## 2. LINE Messaging API 的限制（設計依據）

- 圖片：`{type:"image", originalContentUrl, previewImageUrl}`；JPEG/PNG，原圖 ≤ 10MB，預覽圖 ≤ 1MB。
- 影片：`{type:"video", originalContentUrl, previewImageUrl}`；MP4，≤ 200MB，必須附預覽圖（JPEG/PNG ≤ 1MB）。
- **兩種網址都必須是公開的 HTTPS（TLS 1.2 以上）**，LINE 伺服器要能直接下載，不能帶登入驗證。
- 一次 push 最多 5 個 message object，同一請求計為 1 則額度（依收件人數計），所以「文字＋圖片」放在同一次 push 不會多扣額度。

## 3. 功能需求

1. 範本可附加 0~4 個媒體（圖片或影片），連同文字一次推播（文字一則＋媒體最多四則，合計 ≤ 5）。
2. 文字可以留空（只發圖片／影片），但範本至少要有文字或一個媒體。
3. 變數替換只套用在文字；媒體對每位收件人都一樣。
4. 前端可上傳、預覽、排序、刪除媒體；影片由後端 ffmpeg 自動產生預覽圖。
5. 發送紀錄、重複發送紀錄要看得出這次附了哪些媒體。

## 4. 後端設計（kind=claude）

### 4.1 資料表（新 migration）
- `media_files`：`id, user_id, type ENUM('image','video'), original_path, preview_path, mime, size_bytes, original_name, created_at`。
- `templates` 加 `media_json` TEXT NULL：有序的 `media_files.id` 陣列。
- `send_logs` 加 `template_media_json` TEXT NULL（發送當下的媒體快照：type＋網址）。
- `messages` 加 `media_hash` VARCHAR(64) NULL（媒體 id 陣列排序後的 sha256），去重條件改為 `content + media_hash`。

### 4.2 API
- `POST /api/media`（multipart，需登入）：檢查 MIME（實際內容，不只看副檔名）與大小。
  - 圖片：用 CI4 Image（GD）產生 ≤ 1MB、長邊 ≤ 240px 的 JPEG 預覽圖。
  - 影片：在 `docker/php/Dockerfile` 安裝 ffmpeg，上傳後以 `ffmpeg -ss 1 -i in.mp4 -frames:v 1 -vf scale=240:-2` 自動截圖產生 JPEG 預覽圖（≤ 1MB）；截圖失敗時回 422 並說明原因。前端不需另外上傳預覽圖。
  - 檔名使用隨機 UUID，存到 `backend/public/media/{user_id}/`（或另一個由 nginx 直接提供的目錄）。
- `GET /api/media`：列出自己的媒體；`DELETE /api/media/{id}`：被範本引用時拒絕刪除。
- `Templates::create/update` 接受 `media`（id 陣列），驗證媒體屬於本人，數量 ≤ 4；`index` 回傳媒體詳細資料與公開網址。

### 4.3 發送
- `sendLineMessage()` 改為 `sendLineMessages(string $token, string $to, array $messages)`；`doSend()` 組出 `[text?, ...media]`。
- 公開網址＝`.env` 新增 `app.mediaBaseURL`（必須是 https），未設定時：範本有媒體就拒絕發送，並回傳明確錯誤。
- 錯誤提示（`match`）加上 400 媒體網址無法存取、格式／大小不符的提示。
- `send_log_recipients.message_content` 保留文字；媒體快照寫在 `send_logs.template_media_json`。

### 4.4 基礎設施
- `docker/php/Dockerfile`：`upload_max_filesize=200M`、`post_max_size=210M`、`max_execution_time` 依需求調整。
- `docker/nginx/proxy.conf`、`backend.conf`：`/api/media` 設 `client_max_body_size 210m`；新增 `location /media/` 直接提供靜態檔（不經 PHP），加 `Cache-Control` 標頭。
- 前方的 NPM（Nginx Proxy Manager）也要調整 body size，並確認 `/media/` 是 HTTPS 對外。
- `.gitignore` 排除 `backend/public/media/`；部署腳本確保目錄可寫入且不會被藍綠切換清掉（目前 backend 是 bind mount，沒問題）。

## 5. 前端設計（kind=gemini）

- `services/api.js`：新增 `media.upload(file, preview?)`（FormData，顯示上傳進度）、`media.list`、`media.remove`。
- `Templates.jsx`：文字區下方加「媒體」區塊：上傳按鈕（accept `image/jpeg,image/png,video/mp4`）、前端先檢查大小（圖 10MB、影片 200MB）、縮圖列表（用後端回傳的 preview_url）、拖曳排序、刪除；影片不需另選預覽圖（後端自動截圖）。顯示「文字＋媒體合計 ≤ 5 則」的計數。
- 範本列表卡片顯示媒體縮圖／數量標記。
- `SendNotification.jsx`：預覽區在文字泡泡下方依序顯示圖片／影片縮圖（模擬 LINE 對話）；確認 Modal 標示「本次附帶 N 個媒體」。
- `ActivityLogs`／發送紀錄頁面：顯示 `template_media_json` 的縮圖。
- 不需要新的圖片素材，沿用現有 icon 套件。

## 6. 素材（kind=codex, role=asset）

- 本功能不需要新增插圖或 icon，**不開 asset session**。

## 7. 驗收

1. 上傳 JPG/PNG/MP4 成功，超過大小或格式不符時前後端都會擋下並顯示原因。
2. `https://<網域>/media/...` 不需登入即可下載。
3. 只有文字、文字＋圖、只有影片三種範本實際推播到測試 LINE 帳號，都能正常顯示。
4. 同一天同文字＋同媒體會被去重；同文字但媒體不同則照常發送。
5. 舊範本（沒有 media_json）的行為完全不變。
6. 額度用完（429）的中止邏輯維持正常。

## 8. 已決定事項（2026-12-07）

- 媒體存本機 `backend/public/media/{user_id}/`，由 nginx `/media/` 直接提供；對外 HTTPS 由前方 NPM 負責。
- 影片預覽圖由 PHP 容器內的 ffmpeg 自動截圖。

## 9. 前後端 API 契約（雙方都依此實作）

`POST /api/media`（multipart，欄位 `file`）→ 201
```json
{"id":12,"type":"image","url":"https://<mediaBaseURL>/media/3/uuid.jpg","preview_url":"https://<mediaBaseURL>/media/3/uuid_p.jpg","mime":"image/jpeg","size_bytes":123456,"original_name":"a.jpg","created_at":"..."}
```
錯誤：422 `{"messages":{"error":"原因"}}`。

`GET /api/media` → `[MediaObject...]`；`DELETE /api/media/{id}` → 200，被範本引用時 409。

`GET /api/templates` 每筆多 `media: [MediaObject...]`（依順序）；`POST/PUT /api/templates` 接受 `media: [id...]`（≤ 4）。

`POST /api/notifications/send` 請求格式不變；回應不變。
