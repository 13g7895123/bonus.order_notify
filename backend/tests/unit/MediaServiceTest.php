<?php

namespace Tests\Unit;

use App\Libraries\MediaService;
use CodeIgniter\Database\BaseConnection;
use CodeIgniter\Test\CIUnitTestCase;
use Config\App;

/**
 * MediaService 的測試。
 *
 * 多數案例只驗證純邏輯；資料庫優先順序的兩支測試會使用 CI4 的 tests 連線群組
 * （預設 SQLite :memory:，只建立 settings 資料表），連不上時自動略過。
 *
 * @internal
 */
final class MediaServiceTest extends CIUnitTestCase
{
    private string $originalBaseUrl = '';

    protected function setUp(): void
    {
        parent::setUp();

        $this->originalBaseUrl = (string) config(App::class)->mediaBaseURL;
        config(App::class)->mediaBaseURL = '';
        $this->clearMediaBaseUrlSetting();
        MediaService::resetCache();
    }

    protected function tearDown(): void
    {
        config(App::class)->mediaBaseURL = $this->originalBaseUrl;
        $this->clearMediaBaseUrlSetting();
        MediaService::resetCache();

        parent::tearDown();
    }

    /** 清掉測試資料庫中的媒體網址設定；沒有可用測試資料庫時靜靜略過 */
    private function clearMediaBaseUrlSetting(): void
    {
        try {
            $db = db_connect();
            $db->initialize();
            if ($db->tableExists('settings')) {
                $db->table('settings')->where('key', 'media_base_url')->delete();
            }
        } catch (\Throwable $e) {
            // 純邏輯測試不需要資料庫；連不上時由 baseUrl() 自行退回環境變數
        }
    }

    /** 取得可用的測試資料庫連線，必要時建立 settings 資料表；不可用時回 null */
    private function settingsConnection(): ?BaseConnection
    {
        try {
            $db = db_connect();
            $db->initialize();

            if (!$db->tableExists('settings')) {
                $forge = \Config\Database::forge();
                $forge->addField([
                    'id'         => ['type' => 'INT', 'constraint' => 11, 'unsigned' => true, 'auto_increment' => true],
                    'key'        => ['type' => 'VARCHAR', 'constraint' => 100, 'unique' => true],
                    'value'      => ['type' => 'TEXT', 'null' => true],
                    'created_at' => ['type' => 'DATETIME', 'null' => true],
                    'updated_at' => ['type' => 'DATETIME', 'null' => true],
                ]);
                $forge->addKey('id', true);
                $forge->createTable('settings', true);
            }

            return $db;
        } catch (\Throwable $e) {
            return null;
        }
    }

    public function testMediaHashIsOrderIndependentAndNullWhenEmpty(): void
    {
        $this->assertNull(MediaService::mediaHash([]));
        $this->assertSame(
            MediaService::mediaHash([1, 2, 3]),
            MediaService::mediaHash([3, 1, 2])
        );
        $this->assertNotSame(
            MediaService::mediaHash([1, 2]),
            MediaService::mediaHash([1, 3])
        );
        $this->assertSame(64, strlen((string) MediaService::mediaHash([7])));
    }

    public function testMediaIdsFromTemplateHandlesLegacyAndInvalidJson(): void
    {
        $this->assertSame([], MediaService::mediaIdsFromTemplate(null));
        $this->assertSame([], MediaService::mediaIdsFromTemplate(''));
        $this->assertSame([], MediaService::mediaIdsFromTemplate('not-json'));
        $this->assertSame([], MediaService::mediaIdsFromTemplate('{"a":1}'));
        $this->assertSame([3, 1], MediaService::mediaIdsFromTemplate('[3,"1",1,"x",0,-2]'));
    }

    public function testUrlUsesConfiguredHttpsBase(): void
    {
        config(App::class)->mediaBaseURL = 'https://cdn.example.com/';
        MediaService::resetCache();

        $this->assertSame('https://cdn.example.com/media/3/a.jpg', MediaService::urlFor('/media/3/a.jpg'));
        $this->assertTrue(MediaService::isConfigured());
    }

    public function testIsConfiguredRequiresHttps(): void
    {
        config(App::class)->mediaBaseURL = 'http://cdn.example.com';
        MediaService::resetCache();
        $this->assertFalse(MediaService::isConfigured());

        config(App::class)->mediaBaseURL = 'https://cdn.example.com';
        MediaService::resetCache();
        $this->assertTrue(MediaService::isConfigured());

        config(App::class)->mediaBaseURL = '';
        MediaService::resetCache();
        $this->assertFalse(MediaService::isConfigured());
    }

    public function testUrlFallsBackToRelativePathWhenBaseUrlMissing(): void
    {
        // setUp 已清掉資料庫值並清空環境變數
        $this->assertSame('', MediaService::baseUrl());
        $this->assertSame('none', MediaService::source());
        $this->assertSame('/media/3/a.jpg', MediaService::urlFor('media/3/a.jpg'));
        $this->assertFalse(MediaService::isConfigured());
    }

    public function testNormalizeRequestedIdsTrimsDuplicatesAndRejectsOverflow(): void
    {
        $this->assertSame([1, 2], MediaService::normalizeRequestedIds(['1', 2, 2]));

        $this->expectException(\InvalidArgumentException::class);
        MediaService::normalizeRequestedIds([1, 2, 3, 4, 5]);
    }

    public function testNormalizeRequestedIdsRejectsNonNumericValues(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        MediaService::normalizeRequestedIds(['abc']);
    }

    public function testSafeRelativeMediaPathOnlyAllowsFilesUnderMedia(): void
    {
        $this->assertTrue(MediaService::isSafeRelativeMediaPath('media/3/abc.jpg'));
        $this->assertTrue(MediaService::isSafeRelativeMediaPath('media/3/abc_p.jpg'));

        // 目錄穿越、絕對路徑、反斜線與缺漏 media/ 前綴一律拒絕
        $this->assertFalse(MediaService::isSafeRelativeMediaPath('media/../../.env'));
        $this->assertFalse(MediaService::isSafeRelativeMediaPath('media/3/../../x.jpg'));
        $this->assertFalse(MediaService::isSafeRelativeMediaPath('/etc/passwd'));
        $this->assertFalse(MediaService::isSafeRelativeMediaPath('media\\3\\x.jpg'));
        $this->assertFalse(MediaService::isSafeRelativeMediaPath('other/3/x.jpg'));
        $this->assertFalse(MediaService::isSafeRelativeMediaPath('media/'));
        $this->assertFalse(MediaService::isSafeRelativeMediaPath('media/./x.jpg'));
        $this->assertFalse(MediaService::isSafeRelativeMediaPath(''));
        $this->assertFalse(MediaService::isSafeRelativeMediaPath("media/3/x\0.jpg"));
    }

    public function testAbsoluteMediaPathRejectsTraversalEvenIfFileExists(): void
    {
        // 這兩個路徑都指向 media 之外（後者甚至是真實存在的檔案），必須回 null
        $this->assertNull(MediaService::absoluteMediaPath('media/../composer.json'));
        $this->assertNull(MediaService::absoluteMediaPath('../composer.json'));
        $this->assertNull(MediaService::absoluteMediaPath('media/../../composer.json'));
    }

    public function testSnapshotContainsIdMatchesExactIdOnly(): void
    {
        $snapshot = json_encode([
            ['id' => 12, 'type' => 'image', 'url' => 'https://example.com/a.jpg'],
            ['id' => 7, 'type' => 'video', 'url' => 'https://example.com/b.mp4'],
        ], JSON_UNESCAPED_UNICODE);

        $this->assertTrue(MediaService::snapshotContainsId($snapshot, 12));
        $this->assertTrue(MediaService::snapshotContainsId($snapshot, 7));
        $this->assertFalse(MediaService::snapshotContainsId($snapshot, 1));
        $this->assertFalse(MediaService::snapshotContainsId($snapshot, 2));
        $this->assertFalse(MediaService::snapshotContainsId(null, 12));
        $this->assertFalse(MediaService::snapshotContainsId('not-json', 12));
        $this->assertFalse(MediaService::snapshotContainsId('{"id":12}', 12));
        // 舊資料（沒有 template_media_json）不能被誤判
        $this->assertFalse(MediaService::snapshotContainsId('', 12));
    }

    public function testRemoveMediaIdKeepsOrderAndNullsEmptyList(): void
    {
        $this->assertSame('[3,1]', MediaService::removeMediaId('[3,2,1]', 2));
        $this->assertNull(MediaService::removeMediaId('[5]', 5));
        $this->assertNull(MediaService::removeMediaId(null, 5));
        // 不存在的 id 不影響原順序
        $this->assertSame('[3,2,1]', MediaService::removeMediaId('[3,2,1]', 9));
    }

    public function testToObjectMatchesFrontendContract(): void
    {
        config(App::class)->mediaBaseURL = 'https://cdn.example.com';
        MediaService::resetCache();

        $object = MediaService::toObject([
            'id'            => '12',
            'type'          => 'image',
            'original_path' => 'media/3/a.jpg',
            'preview_path'  => 'media/3/a_p.jpg',
            'mime'          => 'image/jpeg',
            'size_bytes'    => '123',
            'original_name' => 'a.jpg',
            'created_at'    => '2026-12-07 10:00:00',
        ]);

        $this->assertSame([
            'id'            => 12,
            'type'          => 'image',
            'url'           => 'https://cdn.example.com/media/3/a.jpg',
            'preview_url'   => 'https://cdn.example.com/media/3/a_p.jpg',
            'mime'          => 'image/jpeg',
            'size_bytes'    => 123,
            'original_name' => 'a.jpg',
            'created_at'    => '2026-12-07 10:00:00',
        ], $object);
    }

    public function testNormalizeBaseUrlAcceptsAndTrimsValidHttps(): void
    {
        $this->assertSame('', MediaService::normalizeBaseUrl(''));
        $this->assertSame('', MediaService::normalizeBaseUrl("  \t "));
        $this->assertSame('https://cdn.example.com', MediaService::normalizeBaseUrl('https://cdn.example.com'));
        $this->assertSame('https://cdn.example.com', MediaService::normalizeBaseUrl('  https://cdn.example.com/  '));
        $this->assertSame('https://cdn.example.com', MediaService::normalizeBaseUrl('https://cdn.example.com///'));
        $this->assertSame('https://cdn.example.com/notify', MediaService::normalizeBaseUrl('https://cdn.example.com/notify/'));
        $this->assertSame('https://cdn.example.com:8443/notify', MediaService::normalizeBaseUrl('https://cdn.example.com:8443/notify'));
    }

    public function testNormalizeBaseUrlRejectsInvalidValues(): void
    {
        $invalid = [
            ['http://cdn.example.com', 'https'],
            ['ftp://cdn.example.com', 'https'],
            ['https://', '網域'],
            ['https:///media', '格式'],
            ['cdn.example.com', 'https'],
            ['https://cdn.example.com?x=1', '查詢'],
            ['https://cdn.example.com/path?x=1', '查詢'],
            ['https://cdn.example.com/#top', '#'],
            ['https://cdn.example.com/#', '#'],
            ['https://user:pass@cdn.example.com', '帳號'],
            ['https://user@cdn.example.com', '帳號'],
            ['https://cdn example.com', '空白'],
            ['https://cdn.example.com/' . str_repeat('a', 250), '255'],
        ];

        foreach ($invalid as [$input, $expectedMessagePart]) {
            try {
                MediaService::normalizeBaseUrl($input);
            } catch (\InvalidArgumentException $e) {
                $this->assertStringContainsString($expectedMessagePart, $e->getMessage(), '錯誤訊息應說明原因：' . $input);
                continue;
            }

            $this->fail('應該拒絕不合法網址：' . $input);
        }
    }

    public function testDatabaseValueTakesPriorityOverEnvironment(): void
    {
        $db = $this->settingsConnection();
        if ($db === null) {
            $this->markTestSkipped('測試資料庫無法使用，略過資料庫優先順序測試');
        }

        $db->table('settings')->insert([
            'key'        => 'media_base_url',
            'value'      => 'https://db.example.com/notify',
            'created_at' => date('Y-m-d H:i:s'),
            'updated_at' => date('Y-m-d H:i:s'),
        ]);

        config(App::class)->mediaBaseURL = 'https://env.example.com';
        MediaService::resetCache();

        $this->assertSame('https://db.example.com/notify', MediaService::baseUrl());
        $this->assertSame('settings', MediaService::source());
        $this->assertTrue(MediaService::isConfigured());
        $this->assertSame('https://db.example.com/notify/media/3/a.jpg', MediaService::urlFor('media/3/a.jpg'));
    }

    public function testEmptyDatabaseValueFallsBackToEnvironment(): void
    {
        $db = $this->settingsConnection();
        if ($db === null) {
            $this->markTestSkipped('測試資料庫無法使用，略過資料庫退回環境變數測試');
        }

        $db->table('settings')->insert([
            'key'        => 'media_base_url',
            'value'      => '',
            'created_at' => date('Y-m-d H:i:s'),
            'updated_at' => date('Y-m-d H:i:s'),
        ]);

        config(App::class)->mediaBaseURL = 'https://env.example.com/';
        MediaService::resetCache();

        $this->assertSame('https://env.example.com', MediaService::baseUrl());
        $this->assertSame('env', MediaService::source());
        $this->assertSame('https://env.example.com/media/3/a.jpg', MediaService::urlFor('media/3/a.jpg'));
        $this->assertTrue(MediaService::isConfigured());
    }

    public function testDatabaseValueIsTrimmedBeforeUse(): void
    {
        $db = $this->settingsConnection();
        if ($db === null) {
            $this->markTestSkipped('測試資料庫無法使用，略過資料庫值正規化測試');
        }

        $db->table('settings')->insert([
            'key'        => 'media_base_url',
            'value'      => '  https://db.example.com/prefix/  ',
            'created_at' => date('Y-m-d H:i:s'),
            'updated_at' => date('Y-m-d H:i:s'),
        ]);

        MediaService::resetCache();

        $this->assertSame('https://db.example.com/prefix', MediaService::baseUrl());
        $this->assertSame('settings', MediaService::source());
    }
}
