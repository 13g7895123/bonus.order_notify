<?php

namespace App\Controllers\Api;

use App\Libraries\MediaService;
use App\Traits\AuthTrait;
use CodeIgniter\RESTful\ResourceController;

class Templates extends ResourceController
{
    use AuthTrait;

    protected $format = 'json';

    public function index()
    {
        $userId = $this->getCurrentUserId();
        if (!$userId) {
            return $this->failUnauthorized();
        }

        $db = \Config\Database::connect();
        $templates = $db->table('templates')
            ->where('user_id', $userId)
            ->get()->getResultArray();

        // 一次取出所有範本用到的媒體，避免 N+1
        $allMediaIds = [];
        foreach ($templates as $template) {
            foreach (MediaService::mediaIdsFromTemplate($template['media_json'] ?? null) as $mediaId) {
                $allMediaIds[] = $mediaId;
            }
        }
        $mediaMap = MediaService::fetchOwned($userId, array_values(array_unique($allMediaIds)));

        foreach ($templates as &$template) {
            $media = [];
            foreach (MediaService::mediaIdsFromTemplate($template['media_json'] ?? null) as $mediaId) {
                if (isset($mediaMap[$mediaId])) {
                    $media[] = MediaService::toObject($mediaMap[$mediaId]);
                }
            }
            $template['media'] = $media;
        }
        unset($template);

        return $this->respond($templates);
    }

    public function create()
    {
        $userId = $this->getCurrentUserId();
        if (!$userId) {
            return $this->failUnauthorized();
        }

        $json = $this->request->getJSON();
        if (!$json || !isset($json->name)) {
            return $this->failValidationErrors('Name is required');
        }

        try {
            $mediaIds = MediaService::normalizeRequestedIds($json->media ?? []);
        } catch (\InvalidArgumentException $e) {
            return $this->failValidationErrors($e->getMessage());
        }

        $content = (string) ($json->content ?? '');
        if (trim($content) === '' && $mediaIds === []) {
            return $this->failValidationErrors('範本至少需要文字或一個媒體');
        }

        if ($mediaIds !== [] && count(MediaService::fetchOwned($userId, $mediaIds)) !== count($mediaIds)) {
            return $this->failValidationErrors('媒體不存在或不屬於目前使用者');
        }

        $db = \Config\Database::connect();
        $data = [
            'user_id' => $userId,
            'name' => $json->name,
            'content' => $content,
            'variables' => isset($json->variables) ? json_encode($json->variables) : null,
            'media_json' => $mediaIds !== [] ? json_encode($mediaIds) : null,
            'created_at' => date('Y-m-d H:i:s'),
        ];
        $db->table('templates')->insert($data);
        $id = $db->insertID();

        $media = $mediaIds !== []
            ? array_map(
                static fn (array $row) => MediaService::toObject($row),
                MediaService::resolveOwned($userId, $mediaIds)
            )
            : [];

        return $this->respondCreated(['id' => $id, ...$data, 'media' => $media]);
    }

    public function update($id = null)
    {
        $userId = $this->getCurrentUserId();
        if (!$userId) {
            return $this->failUnauthorized();
        }

        if (!$id) return $this->failNotFound();

        $db = \Config\Database::connect();

        // Verify ownership
        $existing = $db->table('templates')->where('id', $id)->where('user_id', $userId)->get()->getRowArray();
        if (!$existing) {
            return $this->failNotFound('Template not found');
        }

        $json = $this->request->getJSON();
        if (!$json) {
            return $this->failValidationErrors('缺少更新資料');
        }

        $data = [
            'updated_at' => date('Y-m-d H:i:s')
        ];
        if (isset($json->name)) $data['name'] = $json->name;
        if (isset($json->variables)) $data['variables'] = json_encode($json->variables);

        $contentChanged = property_exists($json, 'content');
        if ($contentChanged) {
            $data['content'] = (string) ($json->content ?? '');
        }

        $mediaProvided = property_exists($json, 'media');
        $mediaIds      = null;
        if ($mediaProvided) {
            try {
                $mediaIds = MediaService::normalizeRequestedIds($json->media ?? []);
            } catch (\InvalidArgumentException $e) {
                return $this->failValidationErrors($e->getMessage());
            }

            if ($mediaIds !== [] && count(MediaService::fetchOwned($userId, $mediaIds)) !== count($mediaIds)) {
                return $this->failValidationErrors('媒體不存在或不屬於目前使用者');
            }

            $data['media_json'] = $mediaIds !== [] ? json_encode($mediaIds) : null;
        }

        // 只有動到文字或媒體時才需驗證「至少一項」；單純改名不受舊資料影響
        if ($contentChanged || $mediaProvided) {
            $effectiveContent = $contentChanged
                ? $data['content']
                : (string) ($existing['content'] ?? '');
            $effectiveMedia = $mediaProvided
                ? $mediaIds
                : MediaService::mediaIdsFromTemplate($existing['media_json'] ?? null);

            if (trim($effectiveContent) === '' && $effectiveMedia === []) {
                return $this->failValidationErrors('範本至少需要文字或一個媒體');
            }
        }

        $db->table('templates')->where('id', $id)->update($data);

        $response = ['id' => $id, 'success' => true];
        if ($mediaProvided) {
            $response['media'] = $mediaIds !== []
                ? array_map(
                    static fn (array $row) => MediaService::toObject($row),
                    MediaService::resolveOwned($userId, $mediaIds)
                )
                : [];
        }

        return $this->respond($response);
    }

    public function delete($id = null)
    {
        $userId = $this->getCurrentUserId();
        if (!$userId) {
            return $this->failUnauthorized();
        }

        if (!$id) return $this->failNotFound();

        $db = \Config\Database::connect();

        // Verify ownership
        $existing = $db->table('templates')->where('id', $id)->where('user_id', $userId)->get()->getRowArray();
        if (!$existing) {
            return $this->failNotFound('Template not found');
        }

        $db->table('templates')->where('id', $id)->delete();

        return $this->respondDeleted(['id' => $id]);
    }
}
