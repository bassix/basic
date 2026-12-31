<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\DemoSet;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** A header entry of a content set points to a system page by a stable route key, never by a path (#1162). */
#[Group('critical')]
final class DemoSetSystemRouteTest extends TestCase
{
    private string $root = '';

    protected function setUp(): void
    {
        $this->root = sys_get_temp_dir() . '/demo-set-route-' . bin2hex(random_bytes(8));
        mkdir($this->root . '/mini', 0o700, true);
    }

    protected function tearDown(): void
    {
        unlink($this->root . '/mini/set.json');
        rmdir($this->root . '/mini');
        rmdir($this->root);
    }

    #[DataProvider('known')]
    public function testASystemRouteKeyIsAcceptedInTheHeader(string $key): void
    {
        $set = DemoSet::read($this->root, $this->write($key));

        self::assertSame($key, $set->header[0]['value']);
    }

    /** @return iterable<string, array{string}> */
    public static function known(): iterable
    {
        foreach (DemoSet::SYSTEM_ROUTES as $key) {
            yield $key => [$key];
        }
    }

    public function testAHardCodedPathIsRefusedBeforeAnythingChanges(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/Unknown system route/');

        DemoSet::read($this->root, $this->write('/kontakt'));
    }

    private function write(string $value): string
    {
        file_put_contents($this->root . '/mini/set.json', json_encode([
            'name'   => 'mini', 'receipt' => 'project-mini-v1',
            'header' => [['id' => 'contact', 'type' => 'builtin', 'value' => $value, 'labels' => ['de' => 'Kontakt', 'en' => 'Contact']]],
        ], \JSON_THROW_ON_ERROR));

        return 'mini';
    }
}
