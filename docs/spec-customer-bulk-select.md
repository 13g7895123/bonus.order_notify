# SPEC：發送頁客戶「全選」與「僅已改暱稱全選」

## 1. 現況

- `frontend/src/pages/SendNotification.jsx` 的客戶列表只能逐筆點選（`toggleCustomer`），或經由 XLS 匯入自動勾選；沒有全選。
- 列表依 `searchTerm` 過濾（name／custom_name／line_uid）。
- `customers.custom_name` 在 LINE 好友第一次互動時由 `LineWebhook.php`（約第 214 行）自動填入 LINE 顯示名稱；使用者手動修改則經 `Customers::create`（`POST /api/customers`，有 id 時為更新）。
- 因此目前無法從資料判斷暱稱是否「手動改過」。

## 2. 已決定事項（2026-12-08）

- 新增欄位 `customers.custom_name_edited`（TINYINT(1)，預設 0）作為「暱稱已手動修改」標記。
- 既有資料回填：`custom_name` 非空，且（沒有對應的 `line_users` 列，或 `custom_name` ≠ 該 `line_users.display_name`）→ 1，其餘 0。已知限制：客戶之後自行更改 LINE 名稱的，舊暱稱也會被算成已修改。

## 3. 後端（kind=claude）

1. Migration `AddCustomNameEditedToCustomers`：新增欄位並依第 2 節回填（`line_users` 以 `line_uid` 與 `user_id` 對應，與 `Customers::index` 的 join 條件相同）；`down()` 移除欄位。
2. `Customers::create`：
   - 更新既有客戶時：送來的 `custom_name`（trim 後）與原值不同 → 設為 1；改為空字串或 null → 設為 0；相同則不變。
   - 手動新增客戶：`custom_name` 非空 → 1，否則 0。
   - 回應內容包含 `custom_name_edited`。
3. `LineWebhook` 自動建立客戶時明確寫入 `custom_name_edited = 0`。
4. `Customers::index` 已用 `customers.*`，確認回應會帶出 `custom_name_edited`（整數 0／1）。
5. 不改其他 API 的行為。

## 4. 前端（kind=gemini）

在 `SendNotification.jsx` 客戶列表（搜尋框下方、列表上方）新增一列操作：

- 「全選」：把**目前搜尋結果中**的所有客戶加入勾選（保留其他已勾選的）。
- 「僅已改暱稱」：勾選結果**改為**目前搜尋結果中 `custom_name_edited` 為 1 的客戶（取代原本的勾選）。按鈕上顯示符合的人數，人數為 0 時停用。
- 「清除」：清空勾選。
- 顯示「已選 N／共 M 位」。
- 已改暱稱的客戶在列表中加上小標記（例如「已改暱稱」標籤），並以 LINE 顯示名稱（`line_display_name`）作為副標，方便核對。
- 與 XLS 匯入並存：匯入後仍可再用上述按鈕調整；按「清除」不會移除匯入結果面板（與現有 × 按鈕行為區隔）。
- 只改 `SendNotification.jsx`（必要時 `services/api.js`），沿用現有樣式、lucide-react 圖示。

## 5. 素材

不需要，不開 asset session。

## 6. 驗收

1. migration 後，既有資料依第 2 節規則回填正確。
2. 在客戶頁修改暱稱後 `custom_name_edited` 變 1；清空暱稱變 0；新加好友的客戶為 0。
3. 發送頁「全選」只作用於搜尋結果；「僅已改暱稱」取代勾選並只含有標記者；「清除」清空。
4. 用上述按鈕選擇後發送，收件人與勾選一致。
