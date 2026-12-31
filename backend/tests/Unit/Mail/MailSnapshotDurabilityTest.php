<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MailSnapshotDurabilityTest extends TestCase
{
    private const string ID = '019a0000-0000-7000-8000-000000000031';

    /** @return iterable<string, array{string}> */
    public static function boundaries(): iterable
    {
        foreach (['mime-temporary', 'preview-temporary', 'mime', 'preview', 'month', 'year', 'root', 'parent'] as $boundary) {
            yield $boundary => [$boundary];
        }
    }

    #[DataProvider('boundaries')]
    public function testFailedPublicationCannotAcknowledgeAndRetryResyncsOrphans(string $boundary): void
    {
        $root = realpath(sys_get_temp_dir()) . '/basic-mail-durable-' . bin2hex(random_bytes(6));
        $intent = $this->intent();
        $bytes = $this->bytes();
        $failed = false;
        $temporary = 0;
        $seen = [];
        $sync = static function (mixed $stream) use ($root, $boundary, &$failed, &$temporary, &$seen): bool {
            self::assertIsResource($stream);
            $path = stream_get_meta_data($stream)['uri'] ?? throw new \LogicException('Native file stream URI missing.');
            $kind = match (true) {
                str_contains(basename($path), '.mail-') => 1 === ++$temporary ? 'mime-temporary' : 'preview-temporary',
                str_ends_with($path, '.eml')            => 'mime',
                str_ends_with($path, '.json')           => 'preview',
                $path === $root . '/2026/11'            => 'month',
                $path === $root . '/2026'               => 'year',
                $path === $root                         => 'root',
                $path === \dirname($root)               => 'parent',
                default                                 => 'ancestor',
            };
            $seen[] = $kind;

            if (!$failed && $kind === $boundary) {
                $failed = true;

                return false;
            }

            return fsync($stream);
        };
        $store = new FilesystemMailSnapshotStore($root, $sync);

        try {
            try {
                $store->stage($intent, $bytes, $this->preview());
                self::fail('A failed durability boundary must prevent acknowledgment.');
            } catch (\RuntimeException $error) {
                self::assertSame('The mail storage durability boundary failed.', $error->getMessage());
            }
            self::assertTrue($failed);
            self::assertNull($intent->snapshotPath());
            $seen = [];
            $staged = $store->stage($intent, $bytes, $this->preview());
            self::assertSame($bytes, $staged['bytes']);
            self::assertContains('mime', $seen);
            self::assertContains('preview', $seen);
            self::assertContains('month', $seen);
            self::assertContains('year', $seen);
            self::assertContains('root', $seen);
            self::assertContains('parent', $seen);
            self::assertLessThan(array_search('preview', $seen, true), array_search('mime', $seen, true));
            self::assertLessThan(array_search('month', $seen, true), array_search('preview', $seen, true));
            $seen = [];
            self::assertSame($bytes, $store->stage($intent, 'Different retry bytes', $this->preview())['bytes']);
            self::assertSame(['mime', 'preview', 'month', 'year', 'root', 'parent'], \array_slice($seen, 0, 6));
        } finally {
            new FilesystemMailSnapshotStore($root)->delete($intent);
            @rmdir($root . '/2026/11');
            @rmdir($root . '/2026');
            @rmdir($root);
        }
    }

    public function testErasureAcknowledgesOnlyAfterDirectorySyncIncludingAlreadyAbsentRetry(): void
    {
        $root = realpath(sys_get_temp_dir()) . '/basic-mail-durable-' . bin2hex(random_bytes(6));
        $intent = $this->intent();
        $normal = new FilesystemMailSnapshotStore($root);
        $staged = $normal->stage($intent, $this->bytes(), $this->preview());
        $state = new \stdClass();
        $state->fail = true;
        $attempts = 0;
        $store = new FilesystemMailSnapshotStore($root, static function (mixed $stream) use ($state, &$attempts): bool {
            self::assertIsResource($stream);
            ++$attempts;

            return !$state->fail && fsync($stream);
        });

        try {
            try {
                $store->delete($intent);
                self::fail('Removed files do not yet prove durable erasure.');
            } catch (\RuntimeException $error) {
                self::assertSame('The mail storage durability boundary failed.', $error->getMessage());
            }
            self::assertFileDoesNotExist($root . '/' . $staged['path']);
            self::assertFileDoesNotExist($root . '/' . $staged['path'] . '.json');
            self::assertSame(1, $attempts);
            $state->fail = false;
            $store->delete($intent);
            self::assertGreaterThan(1, $attempts, 'Retry must sync even when unlink already succeeded.');
            rmdir($root . '/2026/11');
            rmdir($root . '/2026');
            $before = $attempts;
            $store->delete($intent);
            self::assertGreaterThan($before, $attempts, 'An absent directory still requires its surviving ancestor.');
        } finally {
            @rmdir($root . '/2026/11');
            @rmdir($root . '/2026');
            @rmdir($root);
        }
    }

    private function intent(): MailIntent
    {
        return MailIntent::queueWithId(self::ID, 'contact-reply', '019a0000-0000-7000-8000-000000000032', 'visitor', 'synthetic@example.test', [], new \DateTimeImmutable('2026-11-10T00:00:00Z'), null, null);
    }

    private function bytes(): string
    {
        return 'Message-ID: <' . self::ID . "@basic.invalid>\r\nX-Basic-Intent: " . self::ID . "\r\n\r\nSynthetic original\r\n";
    }

    /** @return array{subject:string,html:string,text:string} */
    private function preview(): array
    {
        return ['subject' => 'Synthetic', 'html' => '<p>Synthetic original</p>', 'text' => 'Synthetic original'];
    }
}
