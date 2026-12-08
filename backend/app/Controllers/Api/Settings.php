<?php

namespace App\Controllers\Api;

use App\Libraries\MediaService;
use CodeIgniter\HTTP\ResponseInterface;
use CodeIgniter\RESTful\ResourceController;
use App\Traits\AuthTrait;
use Config\App as AppConfig;

class Settings extends ResourceController
{
    use AuthTrait;

    /** settings 資料表中儲存媒體公開網址的 key */
    private const MEDIA_BASE_URL_KEY = 'media_base_url';

    protected $format = 'json';

    public function index()
    {
        $currentUser = $this->getCurrentUser();
        if (!$currentUser) {
            return $this->failUnauthorized();
        }

        $db = \Config\Database::connect();
        $settings = $db->table('settings')->get()->getResultArray();

        $kv = [];
        foreach ($settings as $s) {
            $kv[$s['key']] = $s['value'];
        }

        return $this->respond($kv);
    }

    public function update($id = null)
    {
        $currentUser = $this->getCurrentUser();
        if (!$currentUser) {
            return $this->failUnauthorized();
        }

        // Ideally only admin should update settings, checking role
        if (($currentUser['role'] ?? '') !== 'admin') {
            return $this->failForbidden('Only admin can update settings');
        }

        $json = $this->request->getJSON(true); // as array
        if (!$json) return $this->failValidationErrors('Invalid data');

        // 媒體公開網址必須走專用 API，才能套用 https／來源優先順序等驗證
        if (array_key_exists(self::MEDIA_BASE_URL_KEY, $json)) {
            return $this->fail('請使用媒體網址設定 API', 400);
        }

        $db = \Config\Database::connect();

        foreach ($json as $key => $value) {
            // Check existence
            $exists = $db->table('settings')->where('key', $key)->countAllResults() > 0;
            if ($exists) {
                $db->table('settings')->where('key', $key)->update([
                    'value' => $value,
                    'updated_at' => date('Y-m-d H:i:s')
                ]);
            } else {
                $db->table('settings')->insert([
                    'key' => $key,
                    'value' => $value,
                    'created_at' => date('Y-m-d H:i:s')
                ]);
            }
        }

        return $this->respond(['success' => true]);
    }

    /**
     * GET /api/settings/media-base-url
     * 查詢目前媒體公開網址的資料庫值、環境變數值、實際使用值與來源。
     */
    public function getMediaBaseUrl()
    {
        $user = $this->getAdminOrFail();
        if ($user instanceof ResponseInterface) {
            return $user;
        }

        return $this->respond($this->mediaBaseUrlState());
    }

    /**
     * POST /api/settings/media-base-url
     * 儲存（或清除）媒體公開網址，存檔後立即生效。
     */
    public function saveMediaBaseUrl()
    {
        $user = $this->getAdminOrFail();
        if ($user instanceof ResponseInterface) {
            return $user;
        }

        $json = $this->request->getJSON(true);
        if (!is_array($json) || !array_key_exists(self::MEDIA_BASE_URL_KEY, $json)) {
            return $this->fail('請提供 media_base_url', 400);
        }
        if (!is_string($json[self::MEDIA_BASE_URL_KEY])) {
            return $this->fail('media_base_url 必須是字串', 400);
        }

        try {
            $newValue = MediaService::normalizeBaseUrl($json[self::MEDIA_BASE_URL_KEY]);
        } catch (\InvalidArgumentException $e) {
            return $this->fail($e->getMessage(), 400);
        }

        $db  = db_connect();
        $key = self::MEDIA_BASE_URL_KEY;

        try {
            $row      = $db->table('settings')->where('key', $key)->get()->getRowArray();
            $oldValue = (string) ($row['value'] ?? '');
            $now      = date('Y-m-d H:i:s');

            if ($newValue === '') {
                // 空字串代表清除資料庫值，改回使用環境變數
                $db->table('settings')->where('key', $key)->delete();
            } elseif ($row !== null) {
                $db->table('settings')->where('key', $key)->update([
                    'value'      => $newValue,
                    'updated_at' => $now,
                ]);
            } else {
                $db->table('settings')->insert([
                    'key'        => $key,
                    'value'      => $newValue,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        } catch (\Throwable $e) {
            log_message('error', '儲存 settings.' . $key . ' 失敗：' . $e->getMessage());

            return $this->fail('儲存媒體公開網址失敗：' . $e->getMessage(), 500);
        }

        MediaService::resetCache();

        log_message('info', sprintf(
            '媒體公開網址更新：user_id=%d，舊值「%s」→ 新值「%s」',
            (int) ($user['id'] ?? 0),
            $oldValue,
            $newValue
        ));

        return $this->respond($this->mediaBaseUrlState());
    }

    /**
     * POST /api/settings/media-base-url/test
     * 只測試、不存檔；省略 media_base_url 時測試目前的 effective 值。
     */
    public function testMediaBaseUrl()
    {
        $user = $this->getAdminOrFail();
        if ($user instanceof ResponseInterface) {
            return $user;
        }

        $json      = $this->request->getJSON(true);
        $candidate = '';

        if (is_array($json) && array_key_exists(self::MEDIA_BASE_URL_KEY, $json)) {
            if (!is_string($json[self::MEDIA_BASE_URL_KEY])) {
                return $this->fail('media_base_url 必須是字串', 400);
            }

            try {
                $candidate = MediaService::normalizeBaseUrl($json[self::MEDIA_BASE_URL_KEY]);
            } catch (\InvalidArgumentException $e) {
                return $this->fail($e->getMessage(), 400);
            }
        }

        if ($candidate === '') {
            MediaService::resetCache();
            $candidate = MediaService::baseUrl();
        }

        if ($candidate === '') {
            return $this->respond([
                'ok'           => false,
                'tested_url'   => '',
                'status'       => null,
                'content_type' => null,
                'message'      => '尚未設定媒體公開網址（必須為 https），請先輸入並儲存後再測試',
            ]);
        }

        try {
            $media = db_connect()->table('media_files')
                ->orderBy('id', 'DESC')
                ->limit(1)
                ->get()->getRowArray();
        } catch (\Throwable $e) {
            log_message('error', '測試媒體網址時讀取 media_files 失敗：' . $e->getMessage());

            return $this->fail('資料庫讀取失敗，無法測試媒體網址', 500);
        }

        if (!$media || trim((string) ($media['original_path'] ?? '')) === '') {
            return $this->respond([
                'ok'           => null,
                'tested_url'   => '',
                'status'       => null,
                'content_type' => null,
                'message'      => '目前沒有已上傳的媒體可測試，請先上傳一個媒體',
            ]);
        }

        $testedUrl = rtrim($candidate, '/') . '/' . ltrim((string) $media['original_path'], '/');

        return $this->respond($this->headMediaUrl($testedUrl));
    }

    /**
     * 只有管理員可以使用媒體網址設定 API。
     * 未登入回 401、非管理員回 403；通過時回傳使用者資料。
     *
     * @return array<string, mixed>|ResponseInterface
     */
    private function getAdminOrFail()
    {
        $user = $this->getCurrentUser();
        if (!$user) {
            return $this->failUnauthorized('請先登入');
        }
        if (($user['role'] ?? '') !== 'admin') {
            return $this->failForbidden('只有管理員可以查詢或修改媒體公開網址');
        }

        return $user;
    }

    /**
     * GET 與存檔成功時共用的回應格式。
     *
     * @return array<string, mixed>
     */
    private function mediaBaseUrlState(): array
    {
        return [
            'value'      => $this->storedMediaBaseUrl(),
            'env_value'  => rtrim(trim((string) config(AppConfig::class)->mediaBaseURL), '/'),
            'effective'  => MediaService::baseUrl(),
            'source'     => MediaService::source(),
            'configured' => MediaService::isConfigured(),
        ];
    }

    /** 資料庫中的媒體公開網址；沒有或讀取失敗時回空字串 */
    private function storedMediaBaseUrl(): string
    {
        try {
            $row = db_connect()->table('settings')
                ->where('key', self::MEDIA_BASE_URL_KEY)
                ->get()->getRowArray();

            return (string) ($row['value'] ?? '');
        } catch (\Throwable $e) {
            log_message('error', '讀取 settings.' . self::MEDIA_BASE_URL_KEY . ' 失敗：' . $e->getMessage());

            return '';
        }
    }

    /**
     * 對媒體網址送出 HEAD 請求，回傳測試結果。
     * 逾時 5 秒、最多跟隨 3 次轉址、只接受 https；不會把對方回應的 body 放進結果。
     *
     * @return array<string, mixed>
     */
    private function headMediaUrl(string $url): array
    {
        if (!function_exists('curl_init')) {
            return [
                'ok'           => false,
                'tested_url'   => $url,
                'status'       => null,
                'content_type' => null,
                'message'      => '伺服器未啟用 curl，無法測試媒體網址',
            ];
        }

        $ch = curl_init($url);
        if ($ch === false) {
            return [
                'ok'           => false,
                'tested_url'   => $url,
                'status'       => null,
                'content_type' => null,
                'message'      => '無法建立連線，請確認網址是否正確',
            ];
        }

        curl_setopt_array($ch, [
            CURLOPT_NOBODY          => true,
            CURLOPT_RETURNTRANSFER  => true,
            CURLOPT_HEADER          => false,
            CURLOPT_FOLLOWLOCATION  => true,
            CURLOPT_MAXREDIRS       => 3,
            CURLOPT_TIMEOUT         => 5,
            CURLOPT_CONNECTTIMEOUT  => 5,
            CURLOPT_PROTOCOLS       => CURLPROTO_HTTPS,
            CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_USERAGENT       => 'order-notify-media-check/1.0',
        ]);

        curl_exec($ch);

        $status      = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $contentType = (string) curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
        $errno       = curl_errno($ch);
        $error       = curl_error($ch);

        curl_close($ch);

        $mime = strtolower(trim(explode(';', $contentType)[0]));

        $result = [
            'ok'           => false,
            'tested_url'   => $url,
            'status'       => $status > 0 ? $status : null,
            'content_type' => $mime === '' ? null : $mime,
            'message'      => '',
        ];

        if ($errno !== 0) {
            $result['message'] = '連線失敗：' . ($error !== '' ? $error : '錯誤代碼 ' . $errno);

            return $result;
        }

        if ($status === 200 && (str_starts_with($mime, 'image/') || str_starts_with($mime, 'video/'))) {
            $result['ok']      = true;
            $result['message'] = '測試成功，LINE 可以下載媒體';

            return $result;
        }

        if ($status === 200 && str_starts_with($mime, 'text/html')) {
            $result['message'] = '這個網域的 /media/ 沒有轉到後端（拿到網頁），請檢查 proxy 設定';

            return $result;
        }

        if ($status !== 200) {
            $result['message'] = '測試失敗：HTTP ' . $status;

            return $result;
        }

        $result['message'] = '測試失敗：回應內容不是圖片或影片'
            . ($mime !== '' ? '（' . $mime . '）' : '');

        return $result;
    }
}
