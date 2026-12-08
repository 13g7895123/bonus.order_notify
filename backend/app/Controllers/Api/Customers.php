<?php

namespace App\Controllers\Api;

use CodeIgniter\RESTful\ResourceController;
use App\Traits\AuthTrait;

class Customers extends ResourceController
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
        $builder = $db->table('customers');

        // Filter by user_id for multi-tenant isolation
        $builder->where('customers.user_id', $userId);

        // Join with line_users to get LINE profile data
        $builder->select('customers.*, line_users.display_name as line_display_name, line_users.picture_url, line_users.status_message');
        $builder->join('line_users', 'line_users.line_uid = customers.line_uid AND line_users.user_id = customers.user_id', 'left');

        $search = $this->request->getGet('search');
        if ($search) {
            $builder->groupStart()
                ->like('customers.custom_name', $search)
                ->orLike('customers.line_uid', $search)
                ->orLike('line_users.display_name', $search)
                ->groupEnd();
        }

        $customers = $builder->orderBy('customers.created_at', 'DESC')->get()->getResultArray();

        // custom_name_edited 一律以整數 0／1 回傳，供前端判斷「已改暱稱」
        foreach ($customers as &$customer) {
            $customer['custom_name_edited'] = (int)($customer['custom_name_edited'] ?? 0);
        }
        unset($customer);

        return $this->respond($customers);
    }

    public function create()
    {
        $userId = $this->getCurrentUserId();
        if (!$userId) {
            return $this->failUnauthorized();
        }

        $json = $this->request->getJSON();
        if (!$json || !isset($json->line_uid)) {
            return $this->failValidationErrors('line_uid is required');
        }

        $db = \Config\Database::connect();

        // custom_name 正規化：trim 後的空字串視同未設定
        $customName = isset($json->custom_name) && $json->custom_name !== null
            ? trim((string)$json->custom_name)
            : null;

        // Check if update or create
        if (isset($json->id) && $json->id) {
            // Verify ownership before update
            $existing = $db->table('customers')->where('id', $json->id)->where('user_id', $userId)->get()->getRowArray();
            if (!$existing) {
                return $this->failNotFound('Customer not found');
            }

            // 依 SPEC：非空且與原值不同 → 1；空字串／null → 0；相同則維持原標記
            $customNameEdited = (int)($existing['custom_name_edited'] ?? 0);
            if ($customName === null || $customName === '') {
                $customNameEdited = 0;
            } else {
                $existingName = $existing['custom_name'] !== null ? trim((string)$existing['custom_name']) : null;
                if ($customName !== $existingName) {
                    $customNameEdited = 1;
                }
            }

            $data = [
                'line_uid' => $json->line_uid,
                'custom_name' => $customName,
                'custom_name_edited' => $customNameEdited,
                'updated_at' => date('Y-m-d H:i:s')
            ];
            $db->table('customers')->where('id', $json->id)->update($data);
            return $this->respond(['id' => $json->id, ...$data]);
        } else {
            $data = [
                'user_id' => $userId,
                'line_uid' => $json->line_uid,
                'custom_name' => $customName,
                'custom_name_edited' => ($customName !== null && $customName !== '') ? 1 : 0,
                'created_at' => date('Y-m-d H:i:s')
            ];
            $db->table('customers')->insert($data);
            $id = $db->insertID();
            return $this->respondCreated(['id' => $id, ...$data]);
        }
    }

    public function delete($id = null)
    {
        $userId = $this->getCurrentUserId();
        if (!$userId) {
            return $this->failUnauthorized();
        }

        $db = \Config\Database::connect();

        // Verify ownership before delete
        $existing = $db->table('customers')->where('id', $id)->where('user_id', $userId)->get()->getRowArray();
        if (!$existing) {
            return $this->failNotFound('Customer not found');
        }

        $db->table('customers')->where('id', $id)->delete();
        return $this->respondDeleted(['id' => $id]);
    }
}
