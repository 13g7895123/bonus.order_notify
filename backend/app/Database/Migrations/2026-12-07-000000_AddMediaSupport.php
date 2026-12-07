<?php

namespace App\Database\Migrations;

use CodeIgniter\Database\Migration;

/**
 * 通知支援圖片／影片（SPEC: docs/spec-media-messages.md）
 *
 * - 新增 media_files：使用者上傳的圖片／影片與其預覽圖
 * - templates.media_json：有序的 media_files.id 陣列
 * - send_logs.template_media_json：發送當下的媒體快照（type + 網址）
 * - messages.media_hash：媒體 id 排序後的 sha256，去重條件改為 content + media_hash
 *
 * 舊資料不受影響：新欄位皆可為 NULL，既有範本／訊息維持原本行為。
 */
class AddMediaSupport extends Migration
{
    public function up()
    {
        if (!$this->db->tableExists('media_files')) {
            $this->forge->addField([
                'id'            => ['type' => 'INT', 'constraint' => 11, 'unsigned' => true, 'auto_increment' => true],
                'user_id'       => ['type' => 'INT', 'constraint' => 11, 'unsigned' => true],
                'type'          => ['type' => 'ENUM', 'constraint' => ['image', 'video']],
                'original_path' => ['type' => 'VARCHAR', 'constraint' => 255],
                'preview_path'  => ['type' => 'VARCHAR', 'constraint' => 255, 'null' => true],
                'mime'          => ['type' => 'VARCHAR', 'constraint' => 100],
                'size_bytes'    => ['type' => 'BIGINT', 'unsigned' => true, 'default' => 0],
                'original_name' => ['type' => 'VARCHAR', 'constraint' => 255, 'null' => true],
                'created_at'    => ['type' => 'DATETIME', 'null' => true],
            ]);
            $this->forge->addKey('id', true);
            $this->forge->addKey('user_id');
            $this->forge->createTable('media_files', true);
        }

        if (!$this->db->fieldExists('media_json', 'templates')) {
            $this->forge->addColumn('templates', [
                'media_json' => ['type' => 'TEXT', 'null' => true, 'after' => 'variables'],
            ]);
        }

        if (!$this->db->fieldExists('template_media_json', 'send_logs')) {
            $this->forge->addColumn('send_logs', [
                'template_media_json' => ['type' => 'TEXT', 'null' => true, 'after' => 'template_content'],
            ]);
        }

        if (!$this->db->fieldExists('media_hash', 'messages')) {
            $this->forge->addColumn('messages', [
                'media_hash' => ['type' => 'VARCHAR', 'constraint' => 64, 'null' => true, 'after' => 'content'],
            ]);
        }
    }

    public function down()
    {
        if ($this->db->fieldExists('media_hash', 'messages')) {
            $this->forge->dropColumn('messages', 'media_hash');
        }
        if ($this->db->fieldExists('template_media_json', 'send_logs')) {
            $this->forge->dropColumn('send_logs', 'template_media_json');
        }
        if ($this->db->fieldExists('media_json', 'templates')) {
            $this->forge->dropColumn('templates', 'media_json');
        }

        $this->forge->dropTable('media_files', true);
    }
}
