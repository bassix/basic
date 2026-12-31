<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

use App\Core\Customers\Application\Person\ExportSnapshot;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ExportSnapshotTest extends TestCase
{
    private string $directory;

    protected function setUp(): void
    {
        $this->directory = __DIR__ . '/../../../var/data/customer-exports/' . bin2hex(random_bytes(8));
    }

    protected function tearDown(): void
    {
        foreach (['.0.lock', '.1.lock'] as $name) {
            if (is_file($this->directory . '/' . $name)) {
                unlink($this->directory . '/' . $name);
            }
        }
        rmdir($this->directory);
    }

    /** At 128 MiB the old response failed at 11,924 pairs and the read alone at 38,441 (#2877). */
    public function testLongHistoryArrivesWholeWithoutKeepingTheRows(): void
    {
        $expected = hash_init('sha256');
        hash_update($expected, '{"persons":[{"account":{"messages":[');
        $this->expectRows($expected, false);
        hash_update($expected, ']},"comments":[');
        $this->expectRows($expected, true);
        hash_update($expected, ']}]}');

        $actual = hash_init('sha256');
        memory_reset_peak_usage();
        $start = memory_get_usage();
        $snapshot = ExportSnapshot::capture(['persons' => [[
            'account'  => ['messages' => $this->history(false)],
            'comments' => $this->history(true),
        ]]], $this->directory);
        ob_start(static function (string $chunk) use ($actual): string {
            hash_update($actual, $chunk);

            return '';
        }, 8192);

        try {
            $snapshot->send();
        } finally {
            ob_end_flush();
        }

        self::assertLessThan(16 * 1024 * 1024, memory_get_peak_usage() - $start);
        self::assertSame(hash_final($expected), hash_final($actual));
    }

    public function testInvalidLastRowFailsBeforeTheDownloadStarts(): void
    {
        $directory = $this->directory;
        $rows = static function () use ($directory): iterable {
            yield str_repeat('x', 65536);
            self::assertSame(['.', '..', '.0.lock'], scandir($directory));
            self::assertSame(0, filesize($directory . '/.0.lock'));

            yield "\xff";
        };
        $this->expectOutputString('');
        $this->expectException(\JsonException::class);

        ExportSnapshot::capture(['comments' => $rows()], $directory);
    }

    public function testTwoPendingDownloadsHoldBothSlotsUntilClosed(): void
    {
        $first = ExportSnapshot::capture(['id' => 1], $this->directory);
        $second = ExportSnapshot::capture(['id' => 2], $this->directory);
        $this->expectOutputString('{"id":1}{"id":2}{"id":3}');

        try {
            ExportSnapshot::capture([], $this->directory);
            self::fail('A third snapshot must not start.');
        } catch (Rejected $failure) {
            self::assertSame(Rejection::StoreUnavailable, $failure->reason);
        }

        $first->send();
        $third = ExportSnapshot::capture(['id' => 3], $this->directory);
        $second->send();
        $third->send();
    }

    public function testDiskPressureAfterTheFirstWriteReleasesTheSlotWithoutOutput(): void
    {
        $held = ExportSnapshot::capture([], $this->directory);
        $this->expectOutputString('[][]');
        $rows = static function (): iterable {
            yield str_repeat('x', 65536);

            yield str_repeat('y', 65536);
            self::fail('The second write must stop capture.');
        };

        foreach ([(2048 + 128) * 1024 * 1024.0, false] as $low) {
            $checks = 0;
            $free = static function () use (&$checks, $low): float|false {
                return 1 === ++$checks ? 4_000_000_000.0 : $low;
            };

            try {
                ExportSnapshot::capture(['comments' => $rows()], $this->directory, $free);
                self::fail('Storage pressure must refuse the download.');
            } catch (Rejected $failure) {
                self::assertSame(503, $failure->reason->status());
                self::assertSame(2, $checks);
            }
        }
        ExportSnapshot::capture([], $this->directory)->send();
        $held->send();
    }

    public function testEncodedBytesIncludingJsonFramingCannotExceed128MiB(): void
    {
        $rows = static function (): iterable {
            $chunk = str_repeat('x', 65536);

            for ($i = 0; $i < 2048; ++$i) {
                yield $chunk;
            }
            self::fail('The JSON framing puts the last chunk over the limit.');
        };
        $this->expectOutputString('');
        $this->expectException(Rejected::class);
        ExportSnapshot::capture(['comments' => $rows()], $this->directory);
    }

    public function testNamedFieldAfterFlushedListKeepsNamesAndAppendsRepeatedNumbers(): void
    {
        $text = str_repeat('x', 65536) . '",]}';
        $rows = static function () use ($text): iterable {
            yield 0 => 'a';

            yield 0 => ['nested' => [$text, true]];

            yield from range(1, 100);

            yield 'name' => 'b';

            yield 7 => 'c';

            yield '110' => 'd';

            yield 0 => 'e';
        };
        $expected = ['rows' => ['a', ['nested' => [$text, true]], ...range(1, 100), 'name' => 'b', 'c', 110 => 'd', 'e'], 'after' => []];
        $this->expectOutputString(json_encode($expected, \JSON_THROW_ON_ERROR|\JSON_HEX_QUOT));

        ExportSnapshot::capture(['rows' => $rows(), 'after' => []], $this->directory)->send();
    }

    public function testRepeatedNamesReplaceEarlierValuesInPlaceEvenAfterFlush(): void
    {
        $rows = static function (): iterable {
            yield 'name' => 'old';

            yield 'other' => ['name' => str_repeat('},[",', 40000)];

            yield 'name' => ['private' => str_repeat('x', 65536)];

            yield 'name' => 'new';

            yield 'other' => ['name' => 'longer replacement'];
        };
        $this->expectOutputString('{"rows":{"name":"new","other":{"name":"longer replacement"}},"after":[]}');

        ExportSnapshot::capture(['rows' => $rows(), 'after' => []], $this->directory)->send();
    }

    public function testStringIndexReplacesAnAppendedItemBeforeAndAfterPromotion(): void
    {
        $rows = static function (): iterable {
            yield 'old';

            yield '0' => 'new';

            yield 'name' => 'keep';

            yield '0' => 'final';

            yield 0 => 'next';
        };
        $this->expectOutputString('{"rows":{"0":"final","name":"keep","1":"next"}}');

        ExportSnapshot::capture(['rows' => $rows()], $this->directory)->send();
    }

    public function testNegativeStringIndexReplacesThePreviousAppend(): void
    {
        $rows = static function (bool $named): iterable {
            if ($named) {
                yield 'name' => 'keep';
            }

            yield '-5' => 'first';

            yield 'superseded';

            yield '-4' => 'replacement';

            yield '-8' => 'lower';

            yield 'next';
        };
        $expected = '"-5":"first","-4":"replacement","-8":"lower","-3":"next"';
        $this->expectOutputString('{"rows":{' . $expected . '},"named":{"name":"keep",' . $expected . '}}');

        ExportSnapshot::capture(['rows' => $rows(false), 'named' => $rows(true)], $this->directory)->send();
    }

    private function expectRows(\HashContext $expected, bool $comments): void
    {
        $separator = '';

        foreach ($this->history($comments) as $row) {
            hash_update($expected, $separator . json_encode($row, \JSON_THROW_ON_ERROR));
            $separator = ',';
        }
    }

    /** @return iterable<array<string, string|bool>> */
    private function history(bool $comments): iterable
    {
        for ($i = 0; $i < 40000; ++$i) {
            $date = gmdate(\DATE_ATOM, 1700000000 + $i);

            // Each batch starts at zero as it can in AccountMessages.
            yield $i % 100 => $comments
                ? ['post' => 'Example', 'language' => 'en', 'name' => 'Carla', 'text' => str_pad((string) $i, 2000, 'x'), 'created' => $date, 'published' => true]
                : ['kind' => 'password-reset', 'sentAt' => $date];
        }
    }
}
