# SPEC：在設定頁修改媒體公開網址（存檔即生效）

前置：`docs/spec-media-messages.md`（媒體訊息，已上線）。

## 1. 現況

- 媒體公開網址只從環境變數 `app.mediaBaseURL` 讀取（`backend/app/Config/App.php:28`，由 `MediaService::baseUrl()` 取用）。
- 要改這個網址，得登入正式機修改 `.env`，再重建 php 容器。
- 沒有設定時，只要範本含媒體就會拒絕發送（`Notifications.php:158`）。
- `settings` 資料表是 key/value 結構，已有 `invite_code`、`expiry_default_notice` 等設定，存在 `settings.key`／`settings.value`。
- `MediaService::urlFor()` 在每次請求時才組出網址，資料庫只存相對路徑，所以改了根網址之後所有媒體會立即使用新網址，不需要搬資料。

## 2. 目標

管理員可以在「設定」頁填入媒體公開網址。**存檔後馬上生效**，不需要重啟或重建任何服務。存檔前可以先「測試連線」，確認 LINE 下載得到媒體。

## 3. 規則

1. 取值優先順序：資料庫 `settings.media_base_url`（不是空值時）→ 環境變數 `app.mediaBaseURL` → 未設定。
2. 格式驗證（前後端都要做，以後端為準）：
   - 去掉前後空白和結尾的 `/`。
   - 必須是 `https://`，而且有 host。
   - 不可以有 query、fragment 或 userinfo（`user:pass@`）。可以帶路徑前綴，例如 `https://cdn.example.com/notify`。
   - 長度不超過 255。
   - 空字串代表「清除資料庫的值，改回使用環境變數」。
3. 只有管理員（`role === 'admin'`）可以查詢、修改或測試。其他人回 403，未登入回 401。
4. 通用的 `POST /api/settings` 不可以寫入 `media_base_url`，帶這個 key 就回 400 `請使用媒體網址設定 API`，避免繞過驗證。

## 4. 後端（kind=claude）

### 4.1 `MediaService`
- `baseUrl()` 依照 §3.1 的順序取值，同一個請求內用 static 快取。讀資料庫發生例外時，記一筆 log 並改用環境變數，不可以中斷流程。
- 新增 `source(): string`，回傳 `'settings' | 'env' | 'none'`。
- 新增 `normalizeBaseUrl(string $input): string`，依 §3.2 正規化並回傳；不合法時丟出 `\InvalidArgumentException`，訊息用 zh-TW，可以直接顯示給使用者。
- 新增 `resetCache(): void`，給存檔後和測試使用。
- `isConfigured()` 和 `urlFor()` 的對外行為不變，只是改成透過新的 `baseUrl()` 取值。

### 4.2 API（`Config/Routes.php`，放在 api 群組中、`settings` 兩條路由的附近）

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/settings/media-base-url` | 查詢目前狀態 |
| POST | `/api/settings/media-base-url` | 存檔並立即生效 |
| POST | `/api/settings/media-base-url/test` | 只測試、不存檔 |

GET 和 POST 存檔成功時回傳的格式：
```json
{
  "value": "https://order.mercylife.cc",
  "env_value": "",
  "effective": "https://order.mercylife.cc",
  "source": "settings",
  "configured": true
}
```
- `value`：資料庫的值，沒有就是 `""`。`env_value`：環境變數的值。`effective`：實際使用的值。`configured`：等於 `MediaService::isConfigured()`。

POST 存檔，body `{"media_base_url": "https://..."}`：
- 先用 `normalizeBaseUrl` 檢查，不合法回 400 `{"messages":{"error":"<原因>"}}`。
- 合法就 upsert 進 `settings`；空字串則刪掉那一列。接著呼叫 `resetCache()`，回傳上面的格式。
- 寫一筆 info log（記下舊值和新值，以及操作者的 user id）。

POST test，body `{"media_base_url": "https://..."}`；省略時測試目前的 effective 值：
- 先正規化，不合法回 400。
- 取 `media` 資料表最新的一筆（不分擁有者），組成 `{base}/{original_path}`，送出 HEAD 請求（逾時 5 秒、最多跟隨 3 次轉址，只接受 https）。
- 回傳 `{"ok": true|false|null, "tested_url": "...", "status": 200, "content_type": "image/jpeg", "message": "..."}`：
  - 狀態 200 且 content-type 是 `image/*` 或 `video/*` → `ok: true`，`message: "測試成功，LINE 可以下載媒體"`。
  - 回 `text/html` → `ok: false`，提示「這個網域的 /media/ 沒有轉到後端（拿到網頁），請檢查 proxy 設定」。
  - 其他狀態碼或連線失敗 → `ok: false`，附上狀態碼或錯誤原因。
  - 資料表裡沒有任何媒體 → `ok: null`，`message: "目前沒有已上傳的媒體可測試，請先上傳一個媒體"`。
- 回應不可以包含對方回傳的 body。

### 4.3 其他修改
- `Notifications.php:160` 的錯誤訊息改成：`範本包含圖片或影片，但尚未設定媒體公開網址（必須為 https），LINE 無法下載媒體，已拒絕發送。請管理員到「設定」頁的「媒體公開網址」設定後再試。`
- `Api/Settings.php::update`：依 §3.4 擋掉 `media_base_url`。
- `.github/workflows/deploy.yml` 第 86–93 行的檢查只看得到環境變數，可能誤報。警告文字改成：「也可以在系統的『設定』頁設定（資料庫值優先）」。
- 測試：補強 `tests/unit/MediaServiceTest.php`，涵蓋 `normalizeBaseUrl` 的合法與不合法案例（http、沒有 host、有 query、有 userinfo、結尾斜線、空字串），以及資料庫值優先於環境變數、資料庫空值時退回環境變數。

## 5. 前端（kind=gemini）

### 5.1 `services/api.js`
在 `api.settings` 底下新增：
```js
mediaBaseUrl: {
  get:  async () => ...GET  /settings/media-base-url → json
  save: async (media_base_url) => ...POST /settings/media-base-url → 回 Response（同 update 的慣例）
  test: async (media_base_url) => ...POST /settings/media-base-url/test → 回 Response
}
```

### 5.2 `pages/Settings.jsx`
在「邀請碼設定」卡片後面新增**只有管理員看得到**的卡片「媒體公開網址（LINE 圖片／影片）」：
- 說明文字：「LINE 必須透過公開的 https 網址下載範本中的圖片與影片。存檔後立即生效。」
- 目前狀態列：顯示 effective 值和來源標籤（`設定頁` 綠色／`環境變數` 中性色／`未設定` 紅色）。
- 輸入框：預設帶入 `value`。如果 `value` 是空的，placeholder 顯示 `env_value`，env 也空就顯示 `https://你的網域`。
- 輸入框旁邊的「使用目前網域」按鈕：填入 `window.location.origin`。不是 https 的話（本機開發）按鈕要停用，並以 tooltip 說明原因。
- 按鈕：
  - 「測試連線」：呼叫 test，用卡片內的訊息區顯示結果（成功綠、失敗紅、`null` 灰），並顯示 `tested_url`。
  - 「儲存並套用」：先在前端驗證 https，失敗直接提示；通過才呼叫 save。成功後更新狀態列，並顯示「已套用，之後發送立即使用新網址」。
  - 「清除（改用環境變數）」：只在 `value` 不是空值時出現。按下前要 `confirm`，確認後送出空字串。
- 錯誤一律顯示後端回傳的 `messages.error`。
- 樣式沿用頁面現有的 `Card`、`Input`、`Button` 和 CSS 變數（`--success`、`--danger`、`--text-secondary`、`--surface-sunken`），亮色和暗色模式都要正常顯示。圖示使用 lucide-react（例如 `Image`、`Globe`、`PlugZap`），**不需要新的素材**。

## 6. 不在本次範圍
- `GET /api/settings` 目前會回傳所有 key 給所有登入者，這是既有問題，另外處理。
- 不需要素材（asset）session。

## 7. 驗收
1. 管理員在設定頁填 `https://order.mercylife.cc` →「測試連線」成功 →「儲存並套用」→ 回到發送頁，發送含媒體的範本不再出現 mediaBaseURL 錯誤，不需要重啟任何服務。
2. 填 `http://...`、`https://a.com?x=1`、`abc` → 前端和後端都會擋下並顯示原因。
3. 一般使用者看不到這張卡片；直接呼叫這三支 API 都回 403。
4. 按「清除」→ 來源變回「環境變數」或「未設定」。
5. `POST /api/settings {"media_base_url": "..."}` → 400。
6. 後端的 phpunit 全部通過，前端 `npm run build` 成功。
