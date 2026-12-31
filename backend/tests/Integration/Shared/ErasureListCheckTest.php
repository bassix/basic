<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Tests\Support\MediaLockFixture;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;

/** bin/backup.sh asks bin/erasure-list-check.php whether a restore would accept the lists in the archive (#2626). */
final class ErasureListCheckTest extends TestCase
{
    private const string ID = '01952120-4589-7000-8000-000000000001';
    private const string OPERATION = '01952120-4589-7000-9000-000000000001';
    private const string PENDING = '{"id":"' . self::ID . '","at":"2026-11-10T00:00:00+00:00","op":"' . self::OPERATION . '","state":"pending"}' . "\n";
    private const string COMMITTED = '{"op":"' . self::OPERATION . '","state":"committed"}' . "\n";
    private const string ERASED = '{"id":"' . self::ID . '","at":"2026-11-10T00:00:00+00:00"}' . "\n";

    public function testWhatTheApplicationWritesIsWhole(): void
    {
        $root = MediaLockFixture::createDirectory();

        try {
            $at = new \DateTimeImmutable('2026-11-10 08:00:00');
            $contacts = new FilesystemContactDeletionLedger($root);
            $contacts->markCommitted($contacts->beginDeletion(self::ID, $at));
            $contacts->markAborted($contacts->beginDeletion(self::ID, $at));
            $newsletter = new FilesystemNewsletterErasureLedger($root);
            $newsletter->withdraw(new ConsentRecord(self::OPERATION, self::ID, 'newsletter', 'withdrawn', 'v1', 'en', 'form', $at));
            self::assertSame('', file_get_contents($newsletter->livePath()));
            $newsletter->record(self::ID, $at);
            self::assertSame([self::ID], $newsletter->idsFrom($newsletter->livePath()));
            new FilesystemAccountErasureLedger($root)->record(self::ID, $at);
            new FilesystemAccountErasureLedger($root)->record(self::ID, $at, staff: true);

            foreach (['deletions', 'newsletter-erasures', 'newsletter-withdrawals', 'account-erasures'] as $list) {
                self::assertSame([0, "whole\n"], $this->check((string) file_get_contents("{$root}/{$list}.jsonl"), $list), $list);
            }
        } finally {
            new Filesystem()->remove($root);
        }
    }

    /** @return iterable<string, array{string, string, bool}> */
    public static function lists(): iterable
    {
        yield 'a deletion without an outcome: the restored database knows it' => ['deletions', self::PENDING, true];

        yield 'an empty list' => ['deletions', '', true];

        yield 'an outcome without its deletion' => ['deletions', self::COMMITTED, false];

        yield 'the same deletion twice' => ['deletions', self::PENDING . self::PENDING, false];

        yield 'an erasure is not withdrawal evidence' => ['newsletter-withdrawals', self::ERASED, false];

        yield 'an entry of another list' => ['deletions', self::ERASED, false];

        yield 'an entry with one field more' => ['newsletter-erasures', str_replace('}', ',"more":1}', self::ERASED), false];

        yield 'who was staff only' => ['account-erasures', str_replace('}', ',"as":"staff"}', self::ERASED), true];

        yield 'a damaged word for it' => ['account-erasures', str_replace('}', ',"as":"staf"}', self::ERASED), false];

        yield 'the word in a list that does not know it' => ['newsletter-erasures', str_replace('}', ',"as":"staff"}', self::ERASED), false];

        yield 'an identifier that is none' => ['account-erasures', str_replace(self::ID, 'x', self::ERASED), false];

        foreach (['deletions' => self::PENDING, 'newsletter-erasures' => self::ERASED, 'account-erasures' => self::ERASED] as $list => $whole) {
            yield "{$list}: an empty object" => [$list, $whole . "{}\n", false];

            yield "{$list}: a cut line" => [$list, $whole . substr($whole, 0, 60), false];

            yield "{$list}: a line without its end" => [$list, rtrim($whole), false];

            yield "{$list}: an entry behind a cut line" => [$list, substr($whole, 0, 60) . $whole, false];

            yield "{$list}: zeros" => [$list, $whole . str_repeat("\0", 90) . "\n", false];
        }
    }

    #[DataProvider('lists')]
    public function testAListIsWholeOnlyWhenARestoreWouldAcceptIt(string $list, string $content, bool $whole): void
    {
        [$code, $answer] = $this->check($content, $list);

        self::assertSame(0, $code);
        self::assertMatchesRegularExpression($whole ? '/^whole$/' : '/^damaged: \S.*$/', rtrim($answer, "\n"));
    }

    public function testAnotherListIsAMistake(): void
    {
        self::assertSame([2, ''], $this->check(self::ERASED, 'subscribers'));
    }

    /** @return array{int, string} */
    private function check(string $content, string $list): array
    {
        $temporary = MediaLockFixture::createDirectory(); // of this test alone: others run beside it

        try {
            $program = [\PHP_BINARY, \dirname(__DIR__, 3) . '/bin/erasure-list-check.php', $list];
            $process = proc_open($program, [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, null, ['TMPDIR' => $temporary]);
            self::assertIsResource($process);
            fwrite($pipes[0], $content);
            fclose($pipes[0]);
            $answer = (string) stream_get_contents($pipes[1]);
            fclose($pipes[1]);
            fclose($pipes[2]);
            $code = proc_close($process);
            self::assertSame(['.', '..'], scandir($temporary), 'no copy of the list stays');
            // A backup gives the list as a stream from outside the container, the copy to another machine gives it as a file.
            $file = tmpfile();
            self::assertIsResource($file);
            fwrite($file, $content);
            rewind($file);
            $process = proc_open($program, [$file, ['pipe', 'w'], ['pipe', 'w']], $pipes, null, ['TMPDIR' => $temporary]);
            self::assertIsResource($process);
            self::assertSame($answer, stream_get_contents($pipes[1]), 'a file gets the same answer');
            self::assertSame($code, proc_close($process));

            return [$code, $answer];
        } finally {
            new Filesystem()->remove($temporary);
        }
    }
}
