<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\DemoSet;
use App\Core\Newsletter\Infrastructure\ContentSet\SetActivity;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class DemoSetListsTest extends TestCase
{
    private string $root = '';

    protected function setUp(): void
    {
        $this->root = __DIR__ . '/../../../var/set-lists-' . bin2hex(random_bytes(6));
        mkdir($this->root . '/mini', 0o700, true);
        $this->manifest('demo-mini-v1');
    }

    protected function tearDown(): void
    {
        $files = glob($this->root . '/mini/*.json');

        foreach (false === $files ? [] : $files as $file) {
            unlink($file);
        }
        rmdir($this->root . '/mini');
        rmdir($this->root);
    }

    public function testOptionalFileAndDerivedOrExplicitKeys(): void
    {
        self::assertSame([], $this->section()->lists);
        $this->write(['lists' => [['id' => 'news', 'names' => ['de' => ' Nachrichten '], 'public' => true]]]);
        self::assertSame([['id' => 'news', 'key' => 'demo-mini-news', 'names' => ['de' => 'Nachrichten'], 'public' => true]], $this->section()->lists);
        $this->manifest('project-mini-v1');
        self::assertSame('news', $this->section()->lists[0]['key']);
        $this->write(['lists' => [['id' => 'news', 'key' => 'studio', 'names' => ['en' => 'News'], 'public' => false]]]);
        self::assertSame('studio', $this->section()->lists[0]['key']);
    }

    public function testListsJsonAndActivityListsCoexistWithDisjointIdsAndKeys(): void
    {
        $this->activity(['id' => 'history', 'names' => ['en' => 'History'], 'public' => false]);
        $this->write(['lists' => [['id' => 'news', 'names' => ['en' => 'News'], 'public' => true]]]);
        $part = $this->section();
        self::assertSame(['history'], array_column($part->activityLists, 'id'));
        self::assertSame(['news'], array_column($part->lists, 'id'));
        self::assertSame('demo-mini-history', 'demo-mini-' . $part->activityLists[0]['id']);
    }

    /** @param array<string, string> $row */
    #[DataProvider('collidingLists')]
    public function testListsJsonCollidingWithActivityListsIsRefused(array $row): void
    {
        $this->activity(['id' => 'history', 'names' => ['en' => 'History'], 'public' => false]);
        $this->write(['lists' => [$row + ['names' => ['en' => 'News'], 'public' => true]]]);
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/collides/');
        DemoSet::read($this->root, 'mini');
    }

    /** @return iterable<string, array{array<string, string>}> */
    public static function collidingLists(): iterable
    {
        yield 'same id' => [['id' => 'history', 'key' => 'other-key']];

        yield 'same derived key' => [['id' => 'history']];

        yield 'same explicit key' => [['id' => 'other', 'key' => 'demo-mini-history']];
    }

    #[DataProvider('invalidFiles')]
    public function testMalformedListsAreRefused(mixed $data): void
    {
        $this->write($data);
        $this->expectException(\InvalidArgumentException::class);
        DemoSet::read($this->root, 'mini');
    }

    /** @return iterable<string, array{mixed}> */
    public static function invalidFiles(): iterable
    {
        $row = ['id' => 'news', 'names' => ['en' => 'News'], 'public' => true];

        foreach ([null, [], ['lists' => null], ['lists' => new \stdClass()], ['lists' => ['news' => $row]], ['lists' => [], 'extra' => true], ['lists' => array_fill(0, 11, $row)], ['lists' => [$row, $row]], ['lists' => [false]]] as $i => $data) {
            yield 'shape ' . $i => [$data];
        }

        foreach (['id' => ['UPPER', '', str_repeat('x', 41)], 'key' => [null, '-news', 'invalid_key', str_repeat('x', 41)], 'public' => [null, 'true'], 'names' => [[], ['xx' => 'News'], ['en' => ' '], ['en' => str_repeat('x', 81)], ['en' => "News\n"], ['en' => 1]]] as $field => $values) {
            foreach ($values as $i => $value) {
                yield $field . ' ' . $i => [['lists' => [[$field => $value] + $row]]];
            }
        }

        yield 'unsupported description' => [['lists' => [['description' => 'No description'] + $row]]];

        yield 'duplicate key' => [['lists' => [$row, ['id' => 'other', 'key' => 'demo-mini-news'] + $row]]];

        yield 'derived key too long' => [['lists' => [['id' => str_repeat('x', 40)] + $row]]];
    }

    private function manifest(string $receipt): void
    {
        file_put_contents($this->root . '/mini/set.json', json_encode(['name' => 'mini', 'receipt' => $receipt], \JSON_THROW_ON_ERROR));
    }

    /** @param array<string, mixed> $list */
    private function activity(array $list): void
    {
        file_put_contents($this->root . '/mini/activity.json', json_encode(['lists' => [$list]], \JSON_THROW_ON_ERROR));
    }

    private function write(mixed $data): void
    {
        file_put_contents($this->root . '/mini/lists.json', json_encode($data, \JSON_THROW_ON_ERROR));
    }

    private function section(): SetActivity
    {
        $part = DemoSet::read($this->root, 'mini')->parts['newsletter'];
        self::assertInstanceOf(SetActivity::class, $part);

        return $part;
    }
}
