# SPEC：媒體預覽查看與下載

前置：`docs/spec-media-messages.md`、`docs/spec-admin-media.md`（皆已上線）。

## 1. 現況

| 位置 | 目前行為 |
|---|---|
| `Templates.jsx` 範本編輯器媒體卡片、媒體庫抽屜、範本列表卡片 | 只顯示縮圖，點擊沒有放大或播放 |
| `SendNotification.jsx` LINE 預覽泡泡 | 點擊以 `target="_blank"` 開新分頁看原檔 |
| `UserSendStats.jsx` 發送紀錄媒體快照 | 點擊開新分頁 |
| `MediaDetailModal.jsx`（管理員） | 有大圖／`<video controls>` 與複製網址，沒有下載 |

- 檔名是 UUID（`media/{user_id}/{uuid}.jpg`），直接存原檔網址會得到 UUID 檔名；`original_name` 只存在 DB。
- 媒體網址可能是 `app.mediaBaseURL` 指定的網域，和前端不同源時 `<a download>` 會被瀏覽器忽略，無法可靠下載。
- 認證是 HttpOnly cookie（`access_token`），`API_URL` 在正式環境為同源相對路徑 `/api`。

## 2. 功能需求

1. 所有出現媒體縮圖的地方，點擊開啟共用的**媒體預覽視窗**：
   - 圖片：顯示原圖（`url`），在視窗內等比縮放；載入失敗顯示替代圖示與「檔案可能已刪除」。
   - 影片：`<video controls preload="metadata" poster={preview_url} src={url}>`。
   - 顯示原始檔名、類型、大小（有資料時）。
   - 按鈕：「下載」（以原始檔名下載）、「在新分頁開啟」、「關閉」。
   - 同一組媒體（例如一個範本的 4 個媒體）可左右切換（按鈕與鍵盤 ←／→），ESC 關閉，點背景關閉。
2. 下載使用原始檔名；沒有原始檔名時用 `media-{id}.{副檔名}`。
3. 權限：媒體擁有者或管理員可下載；其他人 404（不洩漏存在與否）。
4. 已刪除的媒體（發送紀錄快照仍有網址）：下載回 404，前端提示「此媒體已被刪除」。

## 3. 後端（kind=claude）

### 3.1 API
`GET /api/media/{id}/download`（同時接受 `HEAD`，供前端先觸發 token 自動續期）

- 需登入；`media_files.user_id` 為本人，或目前使用者 `role === 'admin'`，否則 404 `{messages:{error:"媒體不存在"}}`。未登入 401。
- 檔案路徑一律透過 `MediaService::absoluteMediaPath()`（防目錄穿越）；DB 有但檔案不存在 → 404 `{messages:{error:"檔案不存在"}}`。
- 回應：`Content-Type` 為 DB 的 `mime`；`Content-Disposition: attachment; filename="<ASCII 後備檔名>"; filename*=UTF-8''<RFC 5987 編碼的原始檔名>`；`Content-Length`；`X-Content-Type-Options: nosniff`；`Cache-Control: private, no-store`。
- 以串流輸出（影片最大 200MB，不可整檔讀進記憶體；可用 CI4 `DownloadResponse` 的檔案路徑模式，或 `readfile` 搭配關閉輸出緩衝）。`HEAD` 只回標頭。
- 路由：`$routes->match(['get', 'head'], 'media/(:num)/download', 'Media::download/$1');`，放在 `Routes.php` 既有 media 路由旁。
- `docker/nginx/backend.conf` 的 `location ^~ /api/media` 已直接交給 PHP-FPM（300 秒逾時），此路徑自動涵蓋，**不需修改 nginx**；不需 migration。

### 3.2 前後端契約
- 前端以 `${API_URL}/media/${id}/download` 下載；`MediaObject`、`AdminMediaItem`、發送紀錄快照都有 `id`，可直接使用。
- 錯誤格式：`{messages:{error}}`。

## 4. 前端（kind=gemini）

1. 新元件 `frontend/src/components/MediaPreviewModal.jsx`：props `items`（MediaObject 陣列，至少有 `id, type, url, preview_url`，可有 `original_name, size_bytes`）、`initialIndex`、`onClose`。實作第 2 節第 1 點全部行為。
2. `services/api.js` 新增 `api.media.download(item)`：
   - 先 `fetchWithAuth(url, { method: 'HEAD' })`（觸發既有 401 自動續期）；404 時丟出錯誤（訊息依後端，或「此媒體已被刪除」）。
   - 成功後建立 `<a href=url>` 觸發瀏覽器下載（**不要**用 fetch 讀成 blob，避免 200MB 進記憶體）。
3. 套用到：
   - `Templates.jsx`：編輯器媒體卡片（點縮圖預覽；保留既有拖曳、左右移動、移除按鈕，按鈕點擊不可觸發預覽）、媒體庫抽屜（另加「預覽」按鈕，避免與「選擇」衝突）、範本列表卡片縮圖。
   - `SendNotification.jsx`：LINE 預覽泡泡內的媒體改開預覽視窗（取代開新分頁）。
   - `UserSendStats.jsx`：發送紀錄媒體縮圖改開預覽視窗。
   - `MediaDetailModal.jsx`（管理員）：新增「下載」按鈕（呼叫 `api.media.download`）。
4. 容量格式沿用 `utils/format.js`；縮圖沿用 `MediaThumbnail.jsx`；彈窗中的檔名一律以文字節點顯示（不要拼 HTML）。
5. 沿用現有樣式、lucide-react 圖示（如 `Download`、`ExternalLink`、`ChevronLeft/Right`、`X`），不新增套件。

## 5. 素材
不需要，不開 asset session。

## 6. 驗收
1. 各頁面點擊縮圖都會開啟預覽；圖片可看原圖、影片可播放；多個媒體可左右切換、ESC 關閉。
2. 下載的檔名為原始檔名（含中文檔名）；200MB 影片下載時 PHP 記憶體不暴增。
3. 別人的媒體下載回 404；管理員可下載任何人的媒體；未登入 401。
4. 已刪除的媒體：預覽顯示替代圖示，下載提示「此媒體已被刪除」。
5. 範本編輯器既有的拖曳排序、移除、媒體庫選擇功能不受影響。
