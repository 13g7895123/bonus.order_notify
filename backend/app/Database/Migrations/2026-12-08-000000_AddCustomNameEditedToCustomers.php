<?php

namespace App\Database\Migrations;

use CodeIgniter\Database\Migration;

/**
 * 客戶「暱稱已手動修改」標記（SPEC: docs/spec-customer-bulk-select.md 第 2 節）
 *
 * - 新增 customers.custom_name_edited（TINYINT(1)，預設 0）
 * - 既有資料回填：custom_name 非空，且沒有對應的 line_users 列，
 *   或 custom_name 與該 line_users.display_name 不同 → 1，其餘 0。
 *   line_users 以 line_uid + user_id 對應（與 Customers::index 的 join 條件相同）。
 */
class AddCustomNameEditedToCustomers extends Migration
{
    public function up()
    {
        if (!$this->db->fieldExists('custom_name_edited', 'customers')) {
            $this->forge->addColumn('customers', [
                'custom_name_edited' => [
                    'type'       => 'TINYINT',
                    'constraint' => 1,
                    'default'    => 0,
                    'null'       => false,
                    'after'      => 'custom_name',
                ],
            ]);
        }

        // 回填既有資料，規則同 SPEC 第 2 節
        $this->db->query(
            "UPDATE customers c
             LEFT JOIN line_users lu
                    ON lu.line_uid = c.line_uid
                   AND lu.user_id = c.user_id
                SET c.custom_name_edited = CASE
                    WHEN c.custom_name IS NOT NULL
                         AND c.custom_name <> ''
                         AND (lu.id IS NULL OR c.custom_name <> lu.display_name)
                    THEN 1
                    ELSE 0
                END"
        );
    }

    public function down()
    {
        if ($this->db->fieldExists('custom_name_edited', 'customers')) {
            $this->forge->dropColumn('customers', 'custom_name_edited');
        }
    }
}
