<?php

namespace App\Controllers\Api;

use App\Libraries\MediaService;
use App\Traits\AuthTrait;
use CodeIgniter\HTTP\DownloadResponse;
use CodeIgniter\HTTP\Files\UploadedFile;
use CodeIgniter\RESTful\ResourceController;

/**
 * 媒體上傳／列表／刪除／下載（SPEC: docs/spec-media-messages.md 4.2、
 * docs/spec-media-preview-download.md 3）
 *
 *  - POST   /api/media              multipart 欄位 file，回 201 MediaObject
 *  - GET    /api/media              列出自己的媒體
 *  - DELETE /api/media/{id}         被範本引用時回 409
 *  - GET    /api/media/{id}/download 擁有者或 admin 可下載（HEAD 只回標頭）
 */
class Media extends ResourceController
{
    use AuthTrait;

    protected $format = 'json';

    /** 實際 MIME => 儲存資訊 */
    private const ALLOWED = [
        'image/jpeg' => ['type' => 'image', 'ext' => 'jpg', 'max' => MediaService::IMAGE_MAX_BYTES],
        'image/png'  => ['type' => 'image', 'ext' => 'png', 'max' => MediaService::IMAGE_MAX_BYTES],
        'video/mp4'  => ['type' => 'video', 'ext' => 'mp4', 'max' => MediaService::VIDEO_MAX_BYTES],
    ];

    /** 避免超大解析度圖片在解碼時耗盡記憶體 */
    private const MAX_IMAGE_PIXELS = 50_000_000;

    public function index()
    {
        $userId = $this->getCurrentUserId();
        if (!$userId) {
            return $this->failUnauthorized();
        }

        $rows = db_connect()->table('media_files')
            ->where('user_id', $userId)
            ->orderBy('created_at', 'DESC')
            ->orderBy('id', 'DESC')
            ->get()->getResultArray();

        return $this->respond(array_map(static fn (array $row) => MediaService::toObject($row), $rows));
    }

    public function upload()
    {
        $user = $this->getCurrentUser();
        if (!$user) {
            return $this->failUnauthorized();
        }
        $userId = (int) $user['id'];

        // 超過 post_max_size 時 PHP 會丟掉整個 body，$_FILES 為空，
        // 先依 Content-Length 判斷，才能回傳比「請選擇檔案」更清楚的原因。
        if ($this->exceedsPostMaxSize()) {
            return $this->failMedia('上傳內容超過伺服器允許的大小（影片上限 200MB、圖片上限 10MB）');
        }

        $file = $this->request->getFile('file');
        if (!$file instanceof UploadedFile) {
            return $this->failMedia('請選擇要上傳的圖片或影片（multipart 欄位名稱需為 file）');
        }
        if (!$file->isValid()) {
            return $this->failMedia($this->uploadErrorMessage($file));
        }

        $tempPath = $file->getTempName();
        $mime     = $this->detectMime($tempPath);
        $rule     = self::ALLOWED[$mime] ?? null;

        if ($rule === null) {
            return $this->failMedia('不支援的檔案格式，僅接受 JPEG／PNG 圖片與 MP4 影片（實際偵測為 ' . ($mime ?: '未知') . '）');
        }

        $size = (int) $file->getSize();
        if ($size <= 0) {
            return $this->failMedia('檔案是空的，請重新選擇');
        }
        if ($size > $rule['max']) {
            return $this->failMedia($rule['type'] === 'video'
                ? '影片大小不可超過 200MB'
                : '圖片大小不可超過 10MB');
        }

        if ($rule['type'] === 'image' && !$this->validateImagePixels($tempPath)) {
            return $this->failMedia('圖片解析度過大，請縮小後再上傳');
        }

        $relativeDir = 'media/' . $userId;
        $absoluteDir = rtrim(FCPATH, '/\\') . '/' . $relativeDir;
        if (!is_dir($absoluteDir) && !@mkdir($absoluteDir, 0775, true) && !is_dir($absoluteDir)) {
            log_message('error', "[Media] Unable to create upload directory: {$absoluteDir}");

            return $this->failMedia('無法建立媒體儲存目錄，請檢查伺服器權限');
        }

        $uuid          = $this->uuid4();
        $fileName      = $uuid . '.' . $rule['ext'];
        $previewName   = $uuid . '_p.jpg';
        $absoluteOriginal = $absoluteDir . '/' . $fileName;
        $absolutePreview  = $absoluteDir . '/' . $previewName;
        $originalName     = $this->safeOriginalName($file->getClientName());

        try {
            if (!$file->move($absoluteDir, $fileName, true)) {
                throw new \RuntimeException('無法儲存上傳的檔案');
            }
        } catch (\Throwable $e) {
            log_message('error', '[Media] Upload move failed: ' . $e->getMessage());

            return $this->failMedia('無法儲存上傳的檔案：' . $e->getMessage());
        }

        try {
            MediaService::generatePreview($rule['type'], $absoluteOriginal, $absolutePreview);
        } catch (\Throwable $e) {
            @unlink($absoluteOriginal);
            @unlink($absolutePreview);
            log_message('error', '[Media] Preview generation failed: ' . $e->getMessage());

            // ffmpeg 截圖失敗（或系統未安裝 ffmpeg）依 SPEC 回 422 並說明原因
            return $this->failMedia($e->getMessage());
        }

        $db  = db_connect();
        $row = [
            'user_id'       => $userId,
            'type'          => $rule['type'],
            'original_path' => $relativeDir . '/' . $fileName,
            'preview_path'  => $relativeDir . '/' . $previewName,
            'mime'          => $mime,
            'size_bytes'    => $size,
            'original_name' => $originalName,
            'created_at'    => date('Y-m-d H:i:s'),
        ];

        try {
            $inserted = $db->table('media_files')->insert($row);
        } catch (\Throwable $e) {
            @unlink($absoluteOriginal);
            @unlink($absolutePreview);
            log_message('error', '[Media] DB insert failed: ' . $e->getMessage());

            return $this->failMedia('無法寫入媒體資料，請稍後重試');
        }

        if (!$inserted) {
            @unlink($absoluteOriginal);
            @unlink($absolutePreview);

            return $this->failMedia('無法寫入媒體資料，請稍後重試');
        }

        $row['id'] = (int) $db->insertID();

        return $this->respondCreated(MediaService::toObject($row));
    }

    public function delete($id = null)
    {
        $userId = $this->getCurrentUserId();
        if (!$userId) {
            return $this->failUnauthorized();
        }
        if (!$id) {
            return $this->failNotFound('媒體不存在');
        }

        $db  = db_connect();
        $row = $db->table('media_files')
            ->where('id', $id)
            ->where('user_id', $userId)
            ->get()->getRowArray();

        if (!$row) {
            return $this->failNotFound('媒體不存在');
        }

        // 被任一本人的範本引用時拒絕刪除
        $templates = $db->table('templates')
            ->select('id, name, media_json')
            ->where('user_id', $userId)
            ->get()->getResultArray();

        foreach ($templates as $template) {
            if (in_array((int) $id, MediaService::mediaIdsFromTemplate($template['media_json'] ?? null), true)) {
                return $this->response->setStatusCode(409)->setJSON([
                    'messages' => [
                        'error' => '此媒體已被範本「' . $template['name'] . '」使用，請先從範本移除後再刪除',
                    ],
                ]);
            }
        }

        MediaService::deleteFile($row['original_path'] ?? null);
        MediaService::deleteFile($row['preview_path'] ?? null);

        $db->table('media_files')->where('id', $id)->where('user_id', $userId)->delete();

        return $this->respond(['id' => (int) $id, 'success' => true]);
    }

    /**
     * GET/HEAD /api/media/{id}/download
     *
     * 擁有者或管理員可下載；其他人一律 404（不洩漏媒體是否存在）。
     * 檔案以串流輸出（DownloadResponse 每次讀 1MB），HEAD 只回標頭。
     */
    public function download($id = null)
    {
        $user = $this->getCurrentUser();
        if (!$user) {
            return $this->failUnauthorized();
        }

        $mediaId = (int) $id;
        if ($mediaId <= 0) {
            return $this->failNotFound('媒體不存在');
        }

        $row = db_connect()->table('media_files')
            ->where('id', $mediaId)
            ->get()->getRowArray();

        $isAdmin = ($user['role'] ?? '') === 'admin';
        if (!$row || ((int) $row['user_id'] !== (int) $user['id'] && !$isAdmin)) {
            return $this->failNotFound('媒體不存在');
        }

        // 一律經 MediaService 解析路徑（防目錄穿越）；DB 有資料但檔案已刪除 → 404
        $absolute = MediaService::absoluteMediaPath((string) ($row['original_path'] ?? ''));
        if ($absolute === null || !is_file($absolute)) {
            return $this->failNotFound('檔案不存在');
        }

        $fileName  = $this->downloadFileName($row);
        $asciiName = $this->asciiFallbackName(
            $fileName,
            $mediaId,
            (string) ($row['original_path'] ?? '')
        );
        $mime = trim((string) ($row['mime'] ?? ''));
        if ($mime === '') {
            $mime = 'application/octet-stream';
        }

        $disposition = sprintf(
            'attachment; filename="%s"; filename*=UTF-8\'\'%s',
            $this->headerSafeAscii($asciiName),
            rawurlencode($fileName)
        );

        $headers = [
            'Content-Type'           => $mime,
            'Content-Disposition'    => $disposition,
            'Content-Length'         => (string) filesize($absolute),
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control'          => 'private, no-store',
        ];

        // HEAD 只回標頭，不讀取／輸出檔案內容
        if (strtoupper($this->request->getMethod()) === 'HEAD') {
            // Response 建構子預設帶 no-cache；先移除才能得到 SPEC 指定的值
            $this->response->removeHeader('Cache-Control');
            foreach ($headers as $name => $value) {
                $this->response->setHeader($name, $value);
            }

            return $this->response->setStatusCode(200);
        }

        $download = new DownloadResponse($fileName, false);
        $download->setFilePath($absolute);
        $download->setContentType($mime, '');
        $download->removeHeader('Cache-Control');
        foreach ($headers as $name => $value) {
            $download->setHeader($name, $value);
        }

        return $download;
    }

    /** 下載用的原始檔名；沒有原始檔名時為 media-{id}.{副檔名} */
    private function downloadFileName(array $row): string
    {
        $name = $this->safeOriginalName((string) ($row['original_name'] ?? ''));

        if ($name === '' || $name === '.' || $name === '..') {
            $name = 'media-' . (int) ($row['id'] ?? 0) . $this->extensionSuffix((string) ($row['original_path'] ?? ''));
        }

        return $name;
    }

    /**
     * RFC 6266 的 ASCII 後備檔名：只保留可列印 ASCII。
     * 去掉中文後若已無主檔名（例如「測試影片.mp4」→「.mp4」），
     * 改用 media-{id}.{副檔名}，確保所有瀏覽器都能取得合理檔名。
     */
    private function asciiFallbackName(string $name, int $id, string $originalPath): string
    {
        $ascii = preg_replace('/[^\x20-\x7E]/', '', $name) ?? '';
        $ascii = str_replace(['"', '\\'], '', $ascii);
        $ascii = trim(preg_replace('/\s+/', ' ', $ascii) ?? '');

        $base = trim(pathinfo($ascii, PATHINFO_FILENAME), " .\t");
        if ($base === '' || preg_match('/^[.\s-]+$/', $base)) {
            return 'media-' . $id . $this->extensionSuffix($originalPath);
        }

        return mb_substr($ascii, 0, 150);
    }

    /** 依儲存路徑取得副檔名（含開頭的點；沒有時為空字串） */
    private function extensionSuffix(string $path): string
    {
        $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));

        return $ext === '' ? '' : '.' . preg_replace('/[^a-z0-9]/', '', $ext);
    }

    /** 避免標頭注入：ASCII 檔名只留可列印字元與安全符號 */
    private function headerSafeAscii(string $name): string
    {
        $name = preg_replace('/[^\x20-\x7E]/', '', $name) ?? '';
        $name = str_replace(['"', '\\', "\r", "\n"], '', $name);
        $name = trim(preg_replace('/\s+/', ' ', $name) ?? '');

        return $name === '' ? 'download' : mb_substr($name, 0, 150);
    }

    /**
     * 不符合上傳條件時一律回 422（契約：{"messages":{"error":"原因"}}）
     */
    private function failMedia(string $message)
    {
        return $this->response->setStatusCode(422)->setJSON([
            'messages' => ['error' => $message],
        ]);
    }

    private function uploadErrorMessage(UploadedFile $file): string
    {
        return match ($file->getError()) {
            UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE => '檔案超過伺服器允許的上傳大小（影片上限 200MB、圖片上限 10MB）',
            UPLOAD_ERR_NO_FILE     => '請選擇要上傳的檔案',
            UPLOAD_ERR_PARTIAL     => '檔案上傳不完整，請重試',
            UPLOAD_ERR_NO_TMP_DIR  => '伺服器缺少暫存目錄，請聯絡管理員',
            UPLOAD_ERR_CANT_WRITE  => '伺服器無法寫入暫存檔，請聯絡管理員',
            default                => '檔案上傳失敗：' . $file->getErrorString(),
        };
    }

    /** 以檔案內容（finfo）判斷 MIME，不依賴副檔名 */
    private function detectMime(string $path): string
    {
        if (!function_exists('finfo_open')) {
            return '';
        }

        $finfo = finfo_open(FILEINFO_MIME_TYPE);
        if ($finfo === false) {
            return '';
        }

        $mime = finfo_file($finfo, $path);
        finfo_close($finfo);

        $mime = is_string($mime) ? strtolower($mime) : '';

        // 少數環境的 magic database 會給這些別名
        return match ($mime) {
            'image/jpg', 'image/pjpeg' => 'image/jpeg',
            'image/x-png'              => 'image/png',
            'application/mp4'          => 'video/mp4',
            default                    => $mime,
        };
    }

    private function validateImagePixels(string $path): bool
    {
        $info = @getimagesize($path);
        if ($info === false) {
            return false;
        }

        return ($info[0] * $info[1]) <= self::MAX_IMAGE_PIXELS;
    }

    /** 依 Content-Length 判斷是否已超過 php.ini 的 post_max_size */
    private function exceedsPostMaxSize(): bool
    {
        $length = (int) ($this->request->getServer('CONTENT_LENGTH') ?? 0);
        if ($length <= 0) {
            return false;
        }

        $postMax = $this->iniToBytes((string) ini_get('post_max_size'));

        return $postMax > 0 && $length > $postMax;
    }

    private function iniToBytes(string $value): int
    {
        $value = trim($value);
        if ($value === '') {
            return 0;
        }

        $unit  = strtolower(substr($value, -1));
        $bytes = (int) $value;

        return match ($unit) {
            'g' => $bytes * 1024 * 1024 * 1024,
            'm' => $bytes * 1024 * 1024,
            'k' => $bytes * 1024,
            default => $bytes,
        };
    }

    private function safeOriginalName(string $name): string
    {
        $name = basename(str_replace('\\', '/', $name));
        $name = preg_replace('/[\x00-\x1F\x7F]/u', '', $name) ?? '';

        return mb_substr(trim($name), 0, 255);
    }

    private function uuid4(): string
    {
        $data    = random_bytes(16);
        $data[6] = chr((ord($data[6]) & 0x0F) | 0x40); // version 4
        $data[8] = chr((ord($data[8]) & 0x3F) | 0x80); // variant RFC 4122

        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
    }
}
