<?php

namespace Tests\Unit;

use App\Libraries\MediaService;
use CodeIgniter\Test\CIUnitTestCase;
use Config\App;

/**
 * MediaService 的純邏輯測試（不需資料庫、不碰檔案系統）。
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
    }

    protected function tearDown(): void
    {
        config(App::class)->mediaBaseURL = $this->originalBaseUrl;

        parent::tearDown();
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

    public function testUrlFallsBackToRelativePathWhenBaseUrlMissing(): void
    {
        $this->assertSame('/media/3/a.jpg', MediaService::urlFor('media/3/a.jpg'));
        $this->assertFalse(MediaService::isConfigured());
    }

    public function testUrlUsesConfiguredHttpsBase(): void
    {
        config(App::class)->mediaBaseURL = 'https://cdn.example.com/';

        $this->assertSame('https://cdn.example.com/media/3/a.jpg', MediaService::urlFor('/media/3/a.jpg'));
        $this->assertTrue(MediaService::isConfigured());
    }

    public function testIsConfiguredRequiresHttps(): void
    {
        config(App::class)->mediaBaseURL = 'http://cdn.example.com';
        $this->assertFalse(MediaService::isConfigured());

        config(App::class)->mediaBaseURL = 'https://cdn.example.com';
        $this->assertTrue(MediaService::isConfigured());

        config(App::class)->mediaBaseURL = '';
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
}
