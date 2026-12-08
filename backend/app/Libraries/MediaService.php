<?php

namespace App\Libraries;

use Config\App;
use Config\Services;

/**
 * 媒體的共用邏輯：公開網址、範本 media_json 解析、去重 hash、
 * 預覽圖產生與 public/media/ 底下的安全檔案操作。
 *
 * 媒體檔案存於 public/media/{user_id}/，由 nginx 以 /media/ 直接提供；
 * 對外公開根網址優先取自資料庫 settings.media_base_url，其次才是 .env 的
 * app.mediaBaseURL（LINE 要求 https）。
 */
class MediaService
{
    /** settings 資料表中儲存媒體公開網址的 key */
    private const SETTINGS_KEY = 'media_base_url';

    /** 同一個請求內快取 baseUrl 與來源，避免每次組網址都查一次資料庫 */
    private static ?array $baseUrlCache = null;

    /** 一個範本最多附加的媒體數量（加上文字後仍為 LINE 單次 push 的 5 則上限） */
    public const MAX_PER_TEMPLATE = 4;

    public const IMAGE_MAX_BYTES   = 10 * 1024 * 1024;   // LINE 圖片原圖上限
    public const VIDEO_MAX_BYTES   = 200 * 1024 * 1024;  // LINE 影片上限
    public const PREVIEW_MAX_BYTES = 1024 * 1024;         // LINE 預覽圖上限

    /** 預覽圖長邊上限（像素） */
    public const PREVIEW_MAX_EDGE = 240;

    private static function app(): App
    {
        /** @var App $app */
        $app = config(App::class);

        return $app;
    }

    /**
     * 設定的公開根網址（去除結尾斜線；未設定時為空字串）。
     *
     * 取值順序：資料庫 settings.media_base_url（非空時）→ 環境變數
     * app.mediaBaseURL → 未設定。讀資料庫失敗時記一筆 log 並改用環境變數，
     * 不可以中斷發送流程。同一個請求內以 static 快取，存檔後請呼叫 resetCache()。
     */
    public static function baseUrl(): string
    {
        if (self::$baseUrlCache !== null) {
            return self::$baseUrlCache['value'];
        }

        try {
            $row          = db_connect()->table('settings')
                ->where('key', self::SETTINGS_KEY)
                ->get()->getRowArray();
            $fromSettings = rtrim(trim((string) ($row['value'] ?? '')), '/');
        } catch (\Throwable $e) {
            log_message('error', '讀取 settings.' . self::SETTINGS_KEY . ' 失敗，改用環境變數：' . $e->getMessage());
            $fromSettings = '';
        }

        if ($fromSettings !== '') {
            self::$baseUrlCache = ['value' => $fromSettings, 'source' => 'settings'];

            return $fromSettings;
        }

        $fromEnv = self::envBaseUrl();
        self::$baseUrlCache = [
            'value'  => $fromEnv,
            'source' => $fromEnv === '' ? 'none' : 'env',
        ];

        return $fromEnv;
    }

    /** 目前公開根網址的來源：'settings'、'env' 或 'none' */
    public static function source(): string
    {
        self::baseUrl();

        return self::$baseUrlCache['source'] ?? 'none';
    }

    /** 清除同一個請求內的 baseUrl 快取（存檔後與測試使用） */
    public static function resetCache(): void
    {
        self::$baseUrlCache = null;
    }

    /** 環境變數的公開根網址（去除前後空白與結尾斜線） */
    private static function envBaseUrl(): string
    {
        return rtrim(trim((string) (self::app()->mediaBaseURL ?? '')), '/');
    }

    /**
     * 正規化使用者輸入的媒體公開網址。
     *
     * 空字串代表「清除設定」；去掉前後空白與結尾的 `/` 後，必須是帶 host 的
     * https 網址，且不可有 query、fragment 或 userinfo，長度不超過 255。
     * 格式不合法時丟出 \InvalidArgumentException，訊息為可直接顯示的 zh-TW。
     *
     * @throws \InvalidArgumentException
     */
    public static function normalizeBaseUrl(string $input): string
    {
        $url = trim($input);
        if ($url === '') {
            return '';
        }

        $url = rtrim($url, '/');

        if (mb_strlen($url) > 255) {
            throw new \InvalidArgumentException('媒體公開網址不可超過 255 個字元');
        }
        if (preg_match('/[\s\x00-\x1f\x7f\\\\]/', $url) === 1) {
            throw new \InvalidArgumentException('媒體公開網址不可包含空白、控制字元或反斜線');
        }

        $parts = parse_url($url);
        if ($parts === false) {
            throw new \InvalidArgumentException('媒體公開網址格式不正確');
        }
        if (strtolower((string) ($parts['scheme'] ?? '')) !== 'https') {
            throw new \InvalidArgumentException('媒體公開網址必須以 https:// 開頭');
        }
        if ((string) ($parts['host'] ?? '') === '') {
            throw new \InvalidArgumentException('媒體公開網址必須包含網域（host）');
        }
        if (array_key_exists('user', $parts) || array_key_exists('pass', $parts)) {
            throw new \InvalidArgumentException('媒體公開網址不可包含帳號或密碼（user:pass@）');
        }
        if (array_key_exists('query', $parts)) {
            throw new \InvalidArgumentException('媒體公開網址不可包含查詢參數（? 之後的內容）');
        }
        if (array_key_exists('fragment', $parts)) {
            throw new \InvalidArgumentException('媒體公開網址不可包含 # 片段');
        }

        return $url;
    }

    /** LINE 需要可公開下載的 HTTPS 網址 */
    public static function isConfigured(): bool
    {
        $base = self::baseUrl();
        if ($base === '') {
            return false;
        }

        return strtolower((string) parse_url($base, PHP_URL_SCHEME)) === 'https'
            && (string) parse_url($base, PHP_URL_HOST) !== '';
    }

    /**
     * 由資料庫存的相對路徑產生公開網址。
     * 未設定 mediaBaseURL 時退回同源相對路徑（供前端預覽；發送時會另行拒絕）。
     */
    public static function urlFor(string $path): string
    {
        $path = ltrim($path, '/');
        $base = self::baseUrl();

        return $base === '' ? '/' . $path : $base . '/' . $path;
    }

    /** public/media 的絕對路徑（不保證存在） */
    public static function publicMediaRoot(): string
    {
        return rtrim(FCPATH, '/\\') . DIRECTORY_SEPARATOR . 'media';
    }

    /** public/media 的 realpath；目錄不存在或無法解析時回 null */
    public static function mediaRootRealPath(): ?string
    {
        $root = realpath(self::publicMediaRoot());

        return $root === false ? null : $root;
    }

    /**
     * 檢查相對路徑是否只指向 public/media/ 底下。
     * 只接受以 `media/` 開頭、以 `/` 分隔且不含 `.`／`..`／空段的路徑；
     * 反斜線、絕對路徑與空位元組一律拒絕。真正的邊界仍以 realpath 檢查為準。
     */
    public static function isSafeRelativeMediaPath(string $path): bool
    {
        $path = trim($path);
        if ($path === '' || str_contains($path, "\0") || str_contains($path, '\\')) {
            return false;
        }
        if (str_starts_with($path, '/') || preg_match('#^[A-Za-z]:#', $path) === 1) {
            return false;
        }

        $segments = explode('/', $path);
        if (count($segments) < 2 || $segments[0] !== 'media') {
            return false;
        }
        foreach ($segments as $segment) {
            if ($segment === '' || $segment === '.' || $segment === '..') {
                return false;
            }
        }

        return true;
    }

    /**
     * 把 DB 存的相對路徑解析成 public/media 底下的實際路徑。
     * 路徑不合法、檔案不存在或 realpath 跑出 media 根目錄時回 null。
     */
    public static function absoluteMediaPath(?string $relativePath): ?string
    {
        if ($relativePath === null) {
            return null;
        }

        // 相容舊資料可能帶開頭的斜線（沿用 Media::deleteFile 的 ltrim 行為）
        $relativePath = ltrim(trim($relativePath), '/');
        if (!self::isSafeRelativeMediaPath($relativePath)) {
            return null;
        }

        $root = self::mediaRootRealPath();
        if ($root === null) {
            return null;
        }

        $absolute = realpath(rtrim(FCPATH, '/\\') . '/' . ltrim($relativePath, '/'));
        if ($absolute === false) {
            return null;
        }

        $prefix = rtrim($root, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;

        return str_starts_with($absolute, $prefix) ? $absolute : null;
    }

    /** 把 public/ 底下的實際路徑轉成相對於 public/ 的路徑（例：media/3/x.jpg） */
    public static function relativePublicPath(string $absolutePath): ?string
    {
        $absolutePath = realpath($absolutePath);
        if ($absolutePath === false) {
            return null;
        }

        $prefix = rtrim(FCPATH, '/\\') . DIRECTORY_SEPARATOR;
        if (!str_starts_with($absolutePath, $prefix)) {
            return null;
        }

        return str_replace(DIRECTORY_SEPARATOR, '/', substr($absolutePath, strlen($prefix)));
    }

    /**
     * 刪除 public/media 底下的檔案（沿用 Media::deleteFile 的安全檢查）。
     * 路徑不合法或檔案不存在時不做事，回 false。
     */
    public static function deleteFile(?string $relativePath): bool
    {
        $absolute = self::absoluteMediaPath($relativePath);
        if ($absolute === null || !is_file($absolute)) {
            return false;
        }

        return @unlink($absolute);
    }

    /** 依媒體類型產生預覽圖；失敗時丟出 RuntimeException（訊息可直接給使用者） */
    public static function generatePreview(string $type, string $source, string $target): void
    {
        if ($type === 'image') {
            self::createImagePreview($source, $target);

            return;
        }
        if ($type === 'video') {
            self::createVideoPreview($source, $target);

            return;
        }

        throw new \RuntimeException('不支援的媒體類型，無法產生預覽圖');
    }

    /** 轉成前後端契約的 MediaObject */
    public static function toObject(array $row): array
    {
        $original = (string) ($row['original_path'] ?? '');
        $preview  = (string) ($row['preview_path'] ?? '');

        return [
            'id'            => (int) ($row['id'] ?? 0),
            'type'          => (string) ($row['type'] ?? ''),
            'url'           => self::urlFor($original),
            'preview_url'   => $preview !== '' ? self::urlFor($preview) : null,
            'mime'          => (string) ($row['mime'] ?? ''),
            'size_bytes'    => (int) ($row['size_bytes'] ?? 0),
            'original_name' => (string) ($row['original_name'] ?? ''),
            'created_at'    => $row['created_at'] ?? null,
        ];
    }

    /**
     * 解析 templates.media_json（或任何存有 id 陣列的 JSON）。
     * 舊資料為 NULL、格式錯誤或非數字時一律視為空陣列。
     *
     * @return list<int>
     */
    public static function mediaIdsFromTemplate(?string $json): array
    {
        if ($json === null || trim($json) === '') {
            return [];
        }

        $decoded = json_decode($json, true);
        if (!is_array($decoded) || !array_is_list($decoded)) {
            return [];
        }

        $ids = [];
        foreach ($decoded as $id) {
            if (is_int($id) && $id > 0) {
                $ids[] = $id;
            } elseif (is_string($id) && ctype_digit($id) && (int) $id > 0) {
                $ids[] = (int) $id;
            }
        }

        return array_values(array_unique($ids));
    }

    /**
     * 驗證前端送來的 media 欄位（媒體 ID 陣列）。
     * 會去除重複並保留順序，但不會查資料庫。
     *
     * @param mixed $value
     *
     * @return list<int>
     *
     * @throws \InvalidArgumentException
     */
    public static function normalizeRequestedIds($value): array
    {
        if (!is_array($value)) {
            throw new \InvalidArgumentException('media 必須是媒體 ID 陣列');
        }

        $ids = [];
        foreach ($value as $id) {
            if (is_int($id)) {
                $intId = $id;
            } elseif (is_string($id) && ctype_digit($id)) {
                $intId = (int) $id;
            } else {
                throw new \InvalidArgumentException('media 只能包含正整數的媒體 ID');
            }

            if ($intId <= 0) {
                throw new \InvalidArgumentException('media 只能包含正整數的媒體 ID');
            }
            if (!in_array($intId, $ids, true)) {
                $ids[] = $intId;
            }
        }

        if (count($ids) > self::MAX_PER_TEMPLATE) {
            throw new \InvalidArgumentException('每個範本最多只能附加 ' . self::MAX_PER_TEMPLATE . ' 個媒體');
        }

        return $ids;
    }

    /**
     * 取出屬於該使用者的媒體，回傳以 id 為 key 的 map。
     *
     * @param list<int> $ids
     *
     * @return array<int, array<string, mixed>>
     */
    public static function fetchOwned(int $userId, array $ids): array
    {
        if ($ids === []) {
            return [];
        }

        $rows = db_connect()->table('media_files')
            ->where('user_id', $userId)
            ->whereIn('id', $ids)
            ->get()->getResultArray();

        $map = [];
        foreach ($rows as $row) {
            $map[(int) $row['id']] = $row;
        }

        return $map;
    }

    /**
     * 依指定順序取得媒體，並確認每一個都屬於該使用者。
     *
     * @param list<int> $ids
     *
     * @return list<array<string, mixed>>
     *
     * @throws \RuntimeException 有媒體不存在或不屬於該使用者
     */
    public static function resolveOwned(int $userId, array $ids): array
    {
        $map = self::fetchOwned($userId, $ids);

        $ordered = [];
        foreach ($ids as $id) {
            if (!isset($map[$id])) {
                throw new \RuntimeException('媒體不存在或不屬於目前使用者（ID ' . $id . '）');
            }
            $ordered[] = $map[$id];
        }

        return $ordered;
    }

    /**
     * 去重用的媒體 hash：id 排序後取 sha256。
     * 沒有媒體時回傳 null，代表沿用舊資料「只比對文字」的行為。
     *
     * @param list<int> $ids
     */
    public static function mediaHash(array $ids): ?string
    {
        if ($ids === []) {
            return null;
        }

        $ids = array_map(static fn ($id) => (int) $id, $ids);
        sort($ids, SORT_NUMERIC);

        return hash('sha256', json_encode($ids));
    }

    /**
     * 發送紀錄用的媒體快照。
     *
     * @param list<array<string, mixed>> $rows
     *
     * @return list<array<string, mixed>>
     */
    public static function snapshot(array $rows): array
    {
        return array_map(static fn (array $row) => self::toObject($row), $rows);
    }

    /**
     * 發送紀錄的媒體快照（send_logs.template_media_json）是否包含指定媒體 id。
     * 供管理員後台的「發送使用次數」精確比對使用（LIKE 只是粗篩）。
     */
    public static function snapshotContainsId(?string $json, int $id): bool
    {
        if ($json === null || trim($json) === '') {
            return false;
        }

        $decoded = json_decode($json, true);
        if (!is_array($decoded) || !array_is_list($decoded)) {
            return false;
        }

        foreach ($decoded as $item) {
            if (is_array($item) && isset($item['id']) && is_numeric($item['id']) && (int) $item['id'] === $id) {
                return true;
            }
        }

        return false;
    }

    /**
     * 從範本的 media_json 移除一個媒體 id，保留其餘順序。
     * 移除後沒有媒體時回傳 null（與建立範本時的儲存方式一致）。
     */
    public static function removeMediaId(?string $json, int $id): ?string
    {
        $remaining = array_values(array_filter(
            self::mediaIdsFromTemplate($json),
            static fn (int $mediaId) => $mediaId !== $id
        ));

        return $remaining === [] ? null : json_encode($remaining);
    }

    /**
     * 用 CI4 Image（GD）產生長邊 ≤ 240px 的 JPEG 預覽圖，並確保 ≤ 1MB。
     */
    public static function createImagePreview(string $source, string $target): void
    {
        $info = @getimagesize($source);
        if ($info === false) {
            throw new \RuntimeException('圖片內容無法解析，請確認檔案沒有損壞');
        }

        [$width, $height] = $info;
        $scale     = min(1, self::PREVIEW_MAX_EDGE / max($width, $height));
        $newWidth  = max(1, (int) round($width * $scale));
        $newHeight = max(1, (int) round($height * $scale));

        foreach ([85, 70, 55, 40] as $quality) {
            @unlink($target);

            try {
                Services::image('gd')
                    ->withFile($source)
                    ->resize($newWidth, $newHeight, false)
                    ->convert(IMAGETYPE_JPEG)
                    ->save($target, $quality);
            } catch (\Throwable $e) {
                throw new \RuntimeException('無法產生圖片預覽圖：' . $e->getMessage());
            }

            clearstatcache(true, $target);
            if (is_file($target) && filesize($target) > 0 && filesize($target) <= self::PREVIEW_MAX_BYTES) {
                return;
            }
        }

        @unlink($target);

        throw new \RuntimeException('無法產生 1MB 以下的圖片預覽圖');
    }

    /**
     * 用 ffmpeg 擷取影片畫面作為 JPEG 預覽圖（≤ 1MB）。
     * 失敗時丟出 RuntimeException，由呼叫端轉成 422。
     */
    public static function createVideoPreview(string $source, string $target): void
    {
        if (!function_exists('exec')) {
            throw new \RuntimeException('伺服器停用了 exec()，無法使用 ffmpeg 產生影片預覽圖');
        }

        // 先試 1 秒處（依 SPEC）；短片可能無畫面，退回第 0 秒；仍過大則縮小再壓縮
        $attempts = [
            ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-ss', '1', '-i', $source, '-frames:v', '1', '-vf', 'scale=240:-2', $target],
            ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-ss', '0', '-i', $source, '-frames:v', '1', '-vf', 'scale=240:-2', $target],
            ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-ss', '0', '-i', $source, '-frames:v', '1', '-vf', 'scale=160:-2', '-q:v', '8', $target],
        ];

        $lastDetail   = '';
        $lastExitCode = 0;

        foreach ($attempts as $args) {
            @unlink($target);

            $command      = implode(' ', array_map('escapeshellarg', $args)) . ' 2>&1';
            $output       = [];
            $lastExitCode = 0;
            exec($command, $output, $lastExitCode);

            $lastDetail = trim(implode("\n", array_slice($output, -10)));
            // 不要把手機／伺服器內部路徑暴露給使用者
            $lastDetail = str_replace([$source, $target], ['[video]', '[preview]'], $lastDetail);
            clearstatcache(true, $target);

            if ($lastExitCode === 0 && is_file($target) && filesize($target) > 0
                && filesize($target) <= self::PREVIEW_MAX_BYTES) {
                return;
            }
        }

        @unlink($target);

        if ($lastExitCode === 127) {
            throw new \RuntimeException('系統未安裝 ffmpeg，無法產生影片預覽圖');
        }

        throw new \RuntimeException('影片預覽圖產生失敗（ffmpeg 無法讀取此 MP4）'
            . ($lastDetail !== '' ? '：' . mb_substr($lastDetail, 0, 400) : ''));
    }
}
