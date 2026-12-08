# SPEC：媒體公開網址移到「系統設定」頁，並修正側邊欄被遮住

前置：`docs/spec-media-base-url-setting.md`（已上線，commit `43c5a68`）。

## 1. 現況與問題

1. **設定放錯頁面**：「媒體公開網址（LINE 圖片／影片）」卡片放在 `/settings`，側邊欄上這一頁叫「個人設定」。但這個網址是全系統共用的值（存在 `settings.media_base_url`，所有使用者發送時都用它），不屬於個人設定，放在這裡容易被誤解成只影響自己。
2. **側邊欄被遮住**（`components/Sidebar.jsx`、`components/Layout.jsx`）：
   - 管理員的側邊欄共 13 個項目，加上標題、模擬登入提示和底部的使用者資訊／登出／主題切換，總高度超過 `100vh`。
   - 但 `nav` 不能捲動，`Layout` 又設了 `overflow: hidden`，所以底部的區塊會被截掉。
   - 側邊欄只設了 `width: 250px`，沒有設 `flex-shrink: 0`，`main` 也沒有 `min-width: 0`。主內容比較寬時（例如長網址），側邊欄會被擠窄或被主內容蓋住。

## 2. 需求

### 2.1 新增「系統設定」頁（只有管理員能用）
- 路由 `/system-settings`，新增 `pages/SystemSettings.jsx`，並在 `App.jsx` 註冊（用 `ProtectedRoute`）。非管理員進入時顯示「只有管理員可以使用此頁面」，不載入資料。
- 側邊欄管理員區塊的**第一項**新增「系統設定」，圖示用 lucide 的 `SlidersHorizontal`，顯示條件和其他管理員項目相同（`role === 'admin' && !impersonating`）。
- 頁首標題「系統設定」，副標題「以下設定套用到所有使用者」。
- 把「媒體公開網址（LINE 圖片／影片）」卡片**整個搬過來**，行為與 API 都不變（`api.settings.mediaBaseUrl.*`），相關的 state、handler、`normalizeMediaBaseUrl`、常數也一起搬。
- 卡片說明文字前加一句：「此為全系統共用設定，會套用到所有使用者的發送。」
- 搬完後從 `pages/Settings.jsx` 移除這張卡片和所有相關程式碼，不要留下沒用到的 import 或 state。「邀請碼設定」這次不動。

### 2.2 修正側邊欄
- `Sidebar` 最外層加 `flexShrink: 0`。
- 標題區、模擬登入提示、底部區塊都加 `flexShrink: 0`；`nav` 加 `flex: 1`、`minHeight: 0`、`overflowY: 'auto'`。項目太多時只有選單區捲動，底部的使用者資訊、登出、主題切換一定看得到。
- `Layout` 的 `main` 加 `minWidth: 0`，避免主內容撐寬去擠壓側邊欄。
- 不改變現有的配色、間距和選中狀態樣式；亮色、暗色模式都要正常。

## 3. 不需要後端、不需要素材
API 已經是全系統共用（`GET/POST /api/settings/media-base-url` 只限管理員），所以這次只改前端。

## 4. 驗收
1. 管理員的側邊欄第一個管理員項目是「系統設定」。點進去會看到媒體網址卡片，測試、儲存、清除的功能和原本一樣。
2. 「個人設定」頁不再出現媒體網址卡片。
3. 視窗 1366×768、1280×720、1440×900 下，管理員側邊欄的底部（使用者資訊、登出、主題切換）都完整可見。選單太長時選單區可以捲動，側邊欄寬度維持 250px。
4. 系統設定頁輸入很長的網址時，側邊欄不會被擠壓或被蓋住。
5. `npm run build` 成功。
