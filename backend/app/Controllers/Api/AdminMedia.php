<?php

namespace App\Controllers\Api;

use App\Libraries\MediaService;
use App\Traits\AuthTrait;
use CodeIgniter\RESTful\ResourceController;

/**
 * 管理員媒體檔案管理（SPEC: docs/spec-admin-media.md 3）
 *
 *  - GET    /api/admin/media/stats                     總覽統計
 *  - GET    /api/admin/media                           跨使用者列表（篩選／排序／分頁）
 *  - GET    /api/admin/media/{id}                     詳細資訊
 *  - DELETE /api/admin/media/{id}?force=1             刪除
 *  - POST   /api/admin/media/batch-delete             批次刪除（≤ 100）
 *  - POST   /api/admin/media/{id}/regenerate-preview  重新產生預覽圖
 *  - GET    /api/admin/media/integrity                一致性檢查
 *  - POST   /api/admin/media/orphans/delete           清除孤兒檔
 */
class AdminMedia extends ResourceController
{
    use AuthTrait;

    protected $format = 'json';

    /** SPEC：列表固定每頁 20 筆 */
    private const PAGE_SIZE = 20;

    /** SPEC：批次刪除一次最多 100 個 id */
    private const MAX_BATCH_DELETE = 100;

    public function stats()
    {
        if ($response = $this->denyUnlessAdmin()) {
            return $response;
        }

        $db = db_connect();

        $totals = $db->table('media_files')
            ->select(
                "COUNT(*) AS total_count,
                 SUM(CASE WHEN type = 'image' THEN 1 ELSE 0 END) AS image_count,
                 SUM(CASE WHEN type = 'video' THEN 1 ELSE 0 END) AS video_count,
                 COALESCE(SUM(size_bytes), 0) AS total_bytes",
                false
            )
            ->get()->getRowArray();

        $byUser = $db->query(
            'SELECT m.user_id, u.username, u.name, COUNT(*) AS `count`, COALESCE(SUM(m.size_bytes), 0) AS bytes
             FROM media_files m
             LEFT JOIN users u ON u.id = m.user_id
             GROUP BY m.user_id, u.username, u.name
             ORDER BY bytes DESC, m.user_id ASC
             LIMIT 50'
        )->getResultArray();

        $byUser = array_map(static fn (array $row) => [
            'user_id'  => (int) $row['user_id'],
            'username' => (string) ($row['username'] ?? ''),
            'name'     => (string) ($row['name'] ?? ''),
            'count'    => (int) $row['count'],
            'bytes'    => (int) $row['bytes'],
        ], $byUser);

        // public/media 可能尚未建立（全新環境），退回 public/ 所在磁碟
        $diskPath = is_dir(MediaService::publicMediaRoot()) ? MediaService::publicMediaRoot() : FCPATH;
        $free     = @disk_free_space($diskPath);
        $total    = @disk_total_space($diskPath);

        return $this->respond([
            'total_count' => (int) ($totals['total_count'] ?? 0),
            'image_count' => (int) ($totals['image_count'] ?? 0),
            'video_count' => (int) ($totals['video_count'] ?? 0),
            'total_bytes' => (int) ($totals['total_bytes'] ?? 0),
            'disk'        => [
                'free_bytes'  => $free === false ? null : (int) $free,
                'total_bytes' => $total === false ? null : (int) $total,
            ],
            'by_user'     => $byUser,
        ]);
    }

    public function index()
    {
        if ($response = $this->denyUnlessAdmin()) {
            return $response;
        }

        $db = db_connect();

        $pageParam = $this->request->getGet('page');
        $page      = is_scalar($pageParam) ? max(1, (int) $pageParam) : 1;

        $builder = $db->table('media_files m')
            ->select('m.*, u.username AS owner_username, u.name AS owner_name')
            ->join('users u', 'u.id = m.user_id', 'left');

        $userId = $this->request->getGet('user_id');
        if ((is_string($userId) || is_int($userId)) && $userId !== '' && ctype_digit((string) $userId)) {
            $builder->where('m.user_id', (int) $userId);
        }

        $type = $this->request->getGet('type');
        if (in_array($type, ['image', 'video'], true)) {
            $builder->where('m.type', $type);
        }

        $dateFrom = $this->request->getGet('date_from');
        if (is_string($dateFrom) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom) === 1) {
            $builder->where('m.created_at >=', $dateFrom . ' 00:00:00');
        }

        $dateTo = $this->request->getGet('date_to');
        if (is_string($dateTo) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo) === 1) {
            $builder->where('m.created_at <=', $dateTo . ' 23:59:59');
        }

        $keyword = $this->request->getGet('keyword');
        if (is_string($keyword) && trim($keyword) !== '') {
            $builder->like('m.original_name', trim($keyword));
        }

        $sortParam  = $this->request->getGet('sort');
        $sortColumn = $sortParam === 'size_bytes' ? 'm.size_bytes' : 'm.created_at';
        $orderParam = $this->request->getGet('order');
        $order      = is_string($orderParam) && strtolower($orderParam) === 'asc' ? 'ASC' : 'DESC';
        $builder->orderBy($sortColumn, $order)->orderBy('m.id', $order);

        // media_files 量不大，先取回符合條件的資料，再於 PHP 計算引用數與檔案狀態；
        // referenced／status 篩選必須在計算後才能判斷，因此也在 PHP 層過濾後才分頁。
        $rows = $builder->get()->getResultArray();

        $refMap = $this->templateRefMap();

        $items = [];
        foreach ($rows as $row) {
            $items[] = $this->toItem($row, $refMap[(int) $row['id']] ?? []);
        }

        $referenced = $this->request->getGet('referenced');
        if ($referenced === '1' || $referenced === '0') {
            $wantReferenced = $referenced === '1';
            $items = array_values(array_filter(
                $items,
                static fn (array $item) => ($item['template_count'] > 0) === $wantReferenced
            ));
        }

        $status = $this->request->getGet('status');
        if ($status === 'ok' || $status === 'missing') {
            $wantMissing = $status === 'missing';
            $items = array_values(array_filter(
                $items,
                static fn (array $item) => (!$item['file_exists'] || !$item['preview_exists']) === $wantMissing
            ));
        }

        $total = count($items);
        $items = array_slice($items, ($page - 1) * self::PAGE_SIZE, self::PAGE_SIZE);

        return $this->respond([
            'items' => $items,
            'total' => $total,
            'page'  => $page,
            'limit' => self::PAGE_SIZE,
        ]);
    }

    public function show($id = null)
    {
        if ($response = $this->denyUnlessAdmin()) {
            return $response;
        }

        $id = (int) $id;
        if ($id <= 0) {
            return $this->failNotFound('媒體不存在');
        }

        $row = $this->fetchRow($id);
        if (!$row) {
            return $this->failNotFound('媒體不存在');
        }

        $refMap = $this->templateRefMap();
        $item   = $this->toItem($row, $refMap[$id] ?? []);

        $originalPath = (string) ($row['original_path'] ?? '');
        $previewPath  = (string) ($row['preview_path'] ?? '');
        $originalAbs  = MediaService::absoluteMediaPath($originalPath);

        return $this->respond(array_merge($item, [
            'original_path'     => $originalPath,
            'preview_path'      => $previewPath !== '' ? $previewPath : null,
            'actual_size_bytes' => $originalAbs !== null && is_file($originalAbs) ? (int) filesize($originalAbs) : null,
            'meta'              => $this->mediaMeta($row, $originalAbs),
            'templates'         => $refMap[$id] ?? [],
            'send_usage'        => $this->sendUsage($id),
        ]));
    }

    public function delete($id = null)
    {
        if ($response = $this->denyUnlessAdmin()) {
            return $response;
        }

        $id = (int) $id;
        if ($id <= 0) {
            return $this->failNotFound('媒體不存在');
        }

        $result = $this->deleteMedia($id, $this->isTruthy($this->request->getGet('force')));
        if (!$result['ok']) {
            $payload = ['messages' => ['error' => $result['error']]];
            if (!empty($result['templates'])) {
                $payload['templates'] = $result['templates'];
            }

            return $this->response->setStatusCode($result['status'])->setJSON($payload);
        }

        return $this->respond($result['payload']);
    }

    public function batchDelete()
    {
        if ($response = $this->denyUnlessAdmin()) {
            return $response;
        }

        $json = $this->request->getJSON(true);
        $ids  = is_array($json) ? ($json['ids'] ?? null) : null;

        if (!is_array($ids) || $ids === []) {
            return $this->failValidationErrors('請提供要刪除的媒體 id 陣列');
        }
        if (count($ids) > self::MAX_BATCH_DELETE) {
            return $this->failValidationErrors('一次最多刪除 ' . self::MAX_BATCH_DELETE . ' 個媒體');
        }

        $cleanIds = [];
        foreach ($ids as $id) {
            if (is_int($id) && $id > 0) {
                $cleanIds[] = $id;
            } elseif (is_string($id) && ctype_digit($id) && (int) $id > 0) {
                $cleanIds[] = (int) $id;
            } else {
                return $this->failValidationErrors('ids 只能包含正整數的媒體 id');
            }
        }
        $cleanIds = array_values(array_unique($cleanIds));

        $force   = $this->isTruthy($json['force'] ?? false);
        $results = [];
        foreach ($cleanIds as $id) {
            $result = $this->deleteMedia($id, $force);
            $results[] = $result['ok']
                ? ['id' => $id, 'success' => true]
                : ['id' => $id, 'success' => false, 'error' => $result['error']];
        }

        return $this->respond(['results' => $results]);
    }

    public function regeneratePreview($id = null)
    {
        if ($response = $this->denyUnlessAdmin()) {
            return $response;
        }

        $id = (int) $id;
        if ($id <= 0) {
            return $this->failNotFound('媒體不存在');
        }

        $row = $this->fetchRow($id);
        if (!$row) {
            return $this->failNotFound('媒體不存在');
        }

        $type = (string) ($row['type'] ?? '');
        if (!in_array($type, ['image', 'video'], true)) {
            return $this->failMedia('不支援的媒體類型，無法重新產生預覽圖');
        }

        $source = MediaService::absoluteMediaPath((string) ($row['original_path'] ?? ''));
        if ($source === null) {
            return $this->failMedia('原檔不存在，無法重新產生預覽圖');
        }

        $previewPath = (string) ($row['preview_path'] ?? '');
        if (!MediaService::isSafeRelativeMediaPath($previewPath)) {
            $previewPath = $this->derivePreviewPath((string) $row['original_path']);
        }
        if (!MediaService::isSafeRelativeMediaPath($previewPath)) {
            return $this->failMedia('預覽圖路徑不合法，請聯絡系統管理員');
        }

        $target = rtrim(FCPATH, '/\\') . '/' . ltrim($previewPath, '/');
        $dir    = dirname($target);
        if (!is_dir($dir) && !@mkdir($dir, 0775, true) && !is_dir($dir)) {
            return $this->failMedia('無法建立預覽圖目錄，請檢查伺服器權限');
        }

        $root    = MediaService::mediaRootRealPath();
        $dirReal = realpath($dir);
        if ($root === null || $dirReal === false || !str_starts_with($dirReal, $root . DIRECTORY_SEPARATOR)) {
            return $this->failMedia('預覽圖路徑不合法，請聯絡系統管理員');
        }

        try {
            MediaService::generatePreview($type, $source, $target);
        } catch (\Throwable $e) {
            log_message('error', '[AdminMedia] Preview regeneration failed: ' . $e->getMessage());

            return $this->failMedia($e->getMessage());
        }

        if ($previewPath !== (string) ($row['preview_path'] ?? '')) {
            db_connect()->table('media_files')
                ->where('id', $id)
                ->update(['preview_path' => $previewPath]);
        }

        $fresh   = $this->fetchRow($id);
        $refMap  = $this->templateRefMap();

        return $this->respond($this->toItem($fresh, $refMap[$id] ?? []));
    }

    public function integrity()
    {
        if ($response = $this->denyUnlessAdmin()) {
            return $response;
        }

        $db   = db_connect();
        $rows = $db->table('media_files')
            ->select('id, user_id, original_path, preview_path')
            ->get()->getResultArray();

        $dbPaths = [];
        $missing = [];
        foreach ($rows as $row) {
            $originalPath = (string) ($row['original_path'] ?? '');
            $previewPath  = (string) ($row['preview_path'] ?? '');

            $originalExists = $originalPath !== '' && MediaService::absoluteMediaPath($originalPath) !== null;
            $previewExists  = $previewPath !== '' && MediaService::absoluteMediaPath($previewPath) !== null;

            if ($originalPath !== '') {
                $dbPaths[ltrim($originalPath, '/')] = true;
            }
            if ($previewPath !== '') {
                $dbPaths[ltrim($previewPath, '/')] = true;
            }

            if (!$originalExists || !$previewExists) {
                $missing[] = [
                    'id'              => (int) $row['id'],
                    'user_id'         => (int) $row['user_id'],
                    'original_path'   => $originalPath,
                    'preview_path'    => $previewPath !== '' ? $previewPath : null,
                    'original_exists' => $originalExists,
                    'preview_exists'  => $previewExists,
                ];
            }
        }

        $orphans      = [];
        $scannedFiles = 0;
        $rootPath     = MediaService::publicMediaRoot();

        if (is_dir($rootPath)) {
            $iterator = new \RecursiveIteratorIterator(
                new \RecursiveDirectoryIterator($rootPath, \FilesystemIterator::SKIP_DOTS),
                \RecursiveIteratorIterator::LEAVES_ONLY
            );

            foreach ($iterator as $file) {
                if (!$file->isFile() || $file->isLink()) {
                    continue;
                }

                $scannedFiles++;
                $relative = MediaService::relativePublicPath($file->getPathname());
                if ($relative === null || !str_starts_with($relative, 'media/')) {
                    continue;
                }
                if (isset($dbPaths[$relative])) {
                    continue;
                }

                $orphans[] = [
                    'path'        => $relative,
                    'size_bytes'  => (int) $file->getSize(),
                    'modified_at' => date('Y-m-d H:i:s', $file->getMTime()),
                ];
            }
        }

        usort($orphans, static fn (array $a, array $b) => strcmp($a['path'], $b['path']));

        return $this->respond([
            'missing'       => $missing,
            'orphans'       => $orphans,
            'scanned_files' => $scannedFiles,
        ]);
    }

    public function deleteOrphans()
    {
        if ($response = $this->denyUnlessAdmin()) {
            return $response;
        }

        $json  = $this->request->getJSON(true);
        $paths = is_array($json) ? ($json['paths'] ?? null) : null;

        if (!is_array($paths) || $paths === []) {
            return $this->failValidationErrors('請提供要刪除的孤兒檔路徑陣列');
        }

        $db = db_connect();
        $dbPaths = [];
        foreach ($db->table('media_files')->select('original_path, preview_path')->get()->getResultArray() as $row) {
            foreach ([$row['original_path'] ?? null, $row['preview_path'] ?? null] as $path) {
                if (is_string($path) && $path !== '') {
                    $dbPaths[ltrim($path, '/')] = true;
                }
            }
        }

        $root = MediaService::mediaRootRealPath();
        $results = [];

        foreach ($paths as $path) {
            if (!is_string($path) || !MediaService::isSafeRelativeMediaPath($path)) {
                $results[] = [
                    'path'    => is_scalar($path) ? (string) $path : '',
                    'success' => false,
                    'error'   => '路徑不合法（只允許 public/media/ 底下的相對路徑）',
                ];
                continue;
            }

            $candidate = rtrim(FCPATH, '/\\') . '/' . ltrim($path, '/');
            if (is_link($candidate)) {
                $results[] = ['path' => $path, 'success' => false, 'error' => '不允許刪除符號連結'];
                continue;
            }

            $absolute = realpath($candidate);
            if ($absolute === false || !is_file($absolute)) {
                $results[] = ['path' => $path, 'success' => false, 'error' => '檔案不存在'];
                continue;
            }
            if ($root === null || !str_starts_with($absolute, $root . DIRECTORY_SEPARATOR)) {
                $results[] = ['path' => $path, 'success' => false, 'error' => '路徑不允許'];
                continue;
            }

            $relative = MediaService::relativePublicPath($absolute);
            if ($relative === null) {
                $results[] = ['path' => $path, 'success' => false, 'error' => '路徑不允許'];
                continue;
            }
            if (isset($dbPaths[$relative]) || isset($dbPaths[$path])) {
                $results[] = ['path' => $path, 'success' => false, 'error' => '此檔案仍在資料庫中，不可刪除'];
                continue;
            }

            $results[] = @unlink($absolute)
                ? ['path' => $path, 'success' => true]
                : ['path' => $path, 'success' => false, 'error' => '無法刪除檔案'];
        }

        return $this->respond(['results' => $results]);
    }

    /** 非管理員一律 403（沿用既有管理 API 慣例） */
    private function denyUnlessAdmin()
    {
        $user = $this->getCurrentUser();
        if (!$user || ($user['role'] ?? '') !== 'admin') {
            return $this->failForbidden('只有管理員可以存取');
        }

        return null;
    }

    private function failMedia(string $message)
    {
        return $this->response->setStatusCode(422)->setJSON([
            'messages' => ['error' => $message],
        ]);
    }

    private function isTruthy($value): bool
    {
        return filter_var($value, FILTER_VALIDATE_BOOLEAN);
    }

    /** 取得媒體列（含擁有者），不存在時回 null */
    private function fetchRow(int $id): ?array
    {
        $row = db_connect()->table('media_files m')
            ->select('m.*, u.username AS owner_username, u.name AS owner_name')
            ->join('users u', 'u.id = m.user_id', 'left')
            ->where('m.id', $id)
            ->get()->getRowArray();

        return $row ?: null;
    }

    /**
     * 一次取出所有範本的 media_json，建立 media id => 引用範本清單 的 map，
     * 避免列表頁 N+1。
     *
     * @return array<int, list<array{id: int, name: string}>>
     */
    private function templateRefMap(): array
    {
        $rows = db_connect()->table('templates')
            ->select('id, name, media_json')
            ->get()->getResultArray();

        $map = [];
        foreach ($rows as $row) {
            $ref = ['id' => (int) $row['id'], 'name' => (string) $row['name']];
            foreach (MediaService::mediaIdsFromTemplate($row['media_json'] ?? null) as $mediaId) {
                $map[$mediaId][] = $ref;
            }
        }

        return $map;
    }

    /**
     * 建立 AdminMediaItem（MediaObject + user_id／owner／引用數／檔案狀態）。
     *
     * @param list<array{id: int, name: string}> $refs
     */
    private function toItem(array $row, array $refs): array
    {
        $originalPath = (string) ($row['original_path'] ?? '');
        $previewPath  = (string) ($row['preview_path'] ?? '');

        return array_merge(MediaService::toObject($row), [
            'user_id'        => (int) ($row['user_id'] ?? 0),
            'owner'          => [
                'id'       => (int) ($row['user_id'] ?? 0),
                'username' => (string) ($row['owner_username'] ?? ''),
                'name'     => (string) ($row['owner_name'] ?? ''),
            ],
            'template_count' => count($refs),
            'file_exists'    => MediaService::absoluteMediaPath($originalPath) !== null,
            'preview_exists' => $previewPath !== '' && MediaService::absoluteMediaPath($previewPath) !== null,
        ]);
    }

    /**
     * 圖片用 getimagesize、影片用 ffprobe 即時取得屬性；失敗時欄位為 null。
     */
    private function mediaMeta(array $row, ?string $originalAbs): array
    {
        $meta = [
            'width'        => null,
            'height'       => null,
            'duration_sec' => null,
            'codec'        => null,
        ];

        if ($originalAbs === null) {
            return $meta;
        }

        if (($row['type'] ?? '') === 'image') {
            $info = @getimagesize($originalAbs);
            if ($info !== false) {
                $meta['width']  = (int) $info[0];
                $meta['height'] = (int) $info[1];
            }

            return $meta;
        }

        if (($row['type'] ?? '') !== 'video' || !function_exists('exec')) {
            return $meta;
        }

        $command = 'timeout 10 ffprobe -v error -select_streams v:0'
            . ' -show_entries stream=width,height,codec_name:format=duration'
            . ' -of json ' . escapeshellarg($originalAbs);
        $output = [];
        $code   = 0;
        exec($command . ' 2>/dev/null', $output, $code);

        if ($code !== 0) {
            return $meta;
        }

        $data = json_decode(implode("\n", $output), true);
        if (!is_array($data)) {
            return $meta;
        }

        $stream = is_array($data['streams'][0] ?? null) ? $data['streams'][0] : [];
        if (isset($stream['width']) && is_numeric($stream['width'])) {
            $meta['width'] = (int) $stream['width'];
        }
        if (isset($stream['height']) && is_numeric($stream['height'])) {
            $meta['height'] = (int) $stream['height'];
        }
        if (isset($stream['codec_name']) && is_string($stream['codec_name'])) {
            $meta['codec'] = $stream['codec_name'];
        }
        $duration = $data['format']['duration'] ?? null;
        if (is_numeric($duration)) {
            $meta['duration_sec'] = round((float) $duration, 3);
        }

        return $meta;
    }

    /**
     * 比對 send_logs.template_media_json（媒體快照）中的 id。
     * 先用 LIKE 粗篩，再以 json_decode 精確比對，避免 id 1 誤中 id 12。
     */
    private function sendUsage(int $id): array
    {
        $db   = db_connect();
        $rows = $db->query(
            'SELECT created_at, template_media_json FROM send_logs
             WHERE template_media_json LIKE ? OR template_media_json LIKE ?',
            ['%"id":' . $id . ',%', '%"id":' . $id . '}%']
        )->getResultArray();

        $count     = 0;
        $lastSentAt = null;
        foreach ($rows as $row) {
            if (!MediaService::snapshotContainsId($row['template_media_json'] ?? null, $id)) {
                continue;
            }

            $count++;
            $createdAt = $row['created_at'] ?? null;
            if ($lastSentAt === null || ($createdAt !== null && $createdAt > $lastSentAt)) {
                $lastSentAt = $createdAt;
            }
        }

        return ['count' => $count, 'last_sent_at' => $lastSentAt];
    }

    /**
     * 刪除單一媒體；回傳 ['ok'=>true,'payload'=>...] 或
     * ['ok'=>false,'status'=>...,'error'=>...,'templates'=>...]。
     */
    private function deleteMedia(int $id, bool $force): array
    {
        $db  = db_connect();
        $row = $db->table('media_files')->where('id', $id)->get()->getRowArray();

        if (!$row) {
            return ['ok' => false, 'status' => 404, 'error' => '媒體不存在'];
        }

        $refs = $this->templateRefMap()[$id] ?? [];

        if ($refs !== [] && !$force) {
            return [
                'ok'        => false,
                'status'    => 409,
                'error'     => '此媒體已被範本使用，確認要一併從範本移除時請以 force=1 刪除',
                'templates' => $refs,
            ];
        }

        $templates = [];
        if ($force && $refs !== []) {
            $templates = $db->table('templates')
                ->whereIn('id', array_column($refs, 'id'))
                ->get()->getResultArray();

            // 文字為空且移除後媒體也變空的範本，刪了會讓範本完全沒有內容 → 拒絕
            $blocking = [];
            foreach ($templates as $template) {
                $ids = MediaService::mediaIdsFromTemplate($template['media_json'] ?? null);
                if (!in_array($id, $ids, true)) {
                    continue;
                }

                $remaining = array_values(array_filter($ids, static fn (int $mediaId) => $mediaId !== $id));
                if (trim((string) ($template['content'] ?? '')) === '' && $remaining === []) {
                    $blocking[] = ['id' => (int) $template['id'], 'name' => (string) $template['name']];
                }
            }

            if ($blocking !== []) {
                $names = implode('、', array_map(static fn (array $t) => '「' . $t['name'] . '」', $blocking));

                return [
                    'ok'        => false,
                    'status'    => 409,
                    'error'     => '刪除後會使範本' . $names . '沒有任何內容（文字與媒體皆為空），請先編輯該範本',
                    'templates' => $blocking,
                ];
            }
        }

        if ($force && $templates !== []) {
            foreach ($templates as $template) {
                $db->table('templates')->where('id', $template['id'])->update([
                    'media_json' => MediaService::removeMediaId($template['media_json'] ?? null, $id),
                    'updated_at' => date('Y-m-d H:i:s'),
                ]);
            }
        }

        $files = array_values(array_filter([
            (string) ($row['original_path'] ?? ''),
            (string) ($row['preview_path'] ?? ''),
        ], static fn (string $path) => $path !== ''));

        foreach ($files as $file) {
            MediaService::deleteFile($file);
        }

        $db->table('media_files')->where('id', $id)->delete();

        return [
            'ok'      => true,
            'payload' => [
                'id'                    => $id,
                'success'               => true,
                'removed_from_templates' => $refs,
                'files'                 => $files,
            ],
        ];
    }

    /** 預覽圖路徑缺失時，沿用原檔所在目錄與 UUID 檔名推導 */
    private function derivePreviewPath(string $originalPath): string
    {
        $dir  = trim(str_replace('\\', '/', dirname($originalPath)), '/.');
        $base = pathinfo($originalPath, PATHINFO_FILENAME);

        return ($dir !== '' ? $dir . '/' : '') . $base . '_p.jpg';
    }
}
