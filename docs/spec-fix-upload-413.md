# SPEC：修正媒體上傳回「檔案大小超過伺服器限制」（HTTP 413）

## 1. 現象
正式機在範本頁上傳超過約 1MB 的圖片／影片時，前端顯示「檔案大小超過伺服器限制」（`api.media.upload` 收到 HTTP 413 時的訊息）。

## 2. 原因
`docker/nginx/backend.conf`：

- `location ^~ /api/media` 設了 `client_max_body_size 210m`，但內部以 `try_files ... /index.php?$query_string` 做 internal redirect。
- redirect 後由 `location ~ \.php$` 處理，nginx 會以**最終 location** 的設定檢查請求大小；該 location 沒設 `client_max_body_size`，套用預設 1MB → 413。
- 先前的驗證使用 `spark serve`，沒有經過 nginx，因此沒發現。

其他層確認：
- proxy 容器：`scripts/deploy-frontend.sh` 產生的 `/api/media` 區塊直接 `proxy_pass`，210m 有效。
- PHP：`upload_max_filesize=200M`、`post_max_size=210M`（php 映像已重建）。
- NPM：不在 repo 內，需人工確認（NPM 預設 `client_max_body_size 2000m`，若有自訂進階設定可能被覆寫）。

## 3. 修正（後端，kind=claude）
1. `backend.conf` 的 `location ^~ /api/media` 不再 internal redirect，改為直接交給 PHP-FPM：
   - `fastcgi_pass php:9000;`、`include fastcgi_params;`、`fastcgi_param SCRIPT_FILENAME $document_root/index.php;`
   - 保留 `client_max_body_size 210m`、`client_body_timeout 300s`，並加 `fastcgi_read_timeout 300s`、`fastcgi_send_timeout 300s`（ffmpeg 截圖可能較久）。
   - 保留 OPTIONS 預檢處理。
   - 210MB 上限只作用在 `/api/media`，其他 API 維持預設 1MB。
2. 確認 CodeIgniter 路由在這種寫法下仍正確解析 `/api/media`、`/api/media/{id}`（依 `REQUEST_URI`）。
3. `/api/admin/media/*` 不上傳檔案，維持現狀。

## 4. 驗證
- 以 docker compose 啟動 backend-nginx＋php（＋db），經由 **backend-nginx（8081）** 實際上傳：
  - 5MB JPEG → 201（修正前應為 413，請先重現再修）。
  - 50MB MP4 → 201，有預覽圖。
  - 220MB 檔案 → 413（超過 210m）。
  - `GET /api/media`、`DELETE /api/media/{id}` 正常。
  - 其他 API（例如 `POST /api/templates` 送 2MB body）仍為 413，確認上限只放寬在 `/api/media`。
- 另以 `scripts/deploy-frontend.sh` 產生的 proxy 設定串接 proxy 容器（8080）再測一次 5MB 上傳。
- `nginx -t` 通過。

## 5. 部署
`backend.conf` 變更時 `deploy.yml` 會自動重建 backend-nginx，不需額外步驟。前端不需修改；不需要素材。
