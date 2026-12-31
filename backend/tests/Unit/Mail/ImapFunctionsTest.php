<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Infrastructure\Imap\BlockedCall;
use App\Core\Mail\Infrastructure\Imap\DdeboerBounceMailbox;
use App\Core\Mail\Infrastructure\Imap\DdeboerIncomingMailbox;
use App\Core\Mail\Infrastructure\Imap\DdeboerSentMailbox;
use App\Core\Mail\Infrastructure\Imap\ImapConnection;
use App\Core\Mail\Infrastructure\Imap\ImapFailure;
use App\Core\Mail\Infrastructure\Imap\ImapFolderCheck;
use App\Core\Mail\Infrastructure\Imap\ImapFolderSession;
use App\Core\Mail\Infrastructure\Imap\ImapFunctions;
use App\Core\Mail\Infrastructure\Imap\ImapListing;
use App\Core\Mail\Infrastructure\Imap\ImapRequirements;
use App\Core\Mail\Infrastructure\Imap\InboundParts;
use App\Core\Mail\Infrastructure\Imap\SharedMailServerState;
use App\Core\Shared\Infrastructure\PhpCommandLine;
use Ddeboer\Imap\Connection;
use Ddeboer\Imap\ImapResource;
use Ddeboer\Imap\Mailbox;
use Ddeboer\Imap\Server;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

/**
 * A server may switch off every function alone (issue 3124). A process that ends in the middle leaves a wait without a limit, and
 * a check that does not know a function says OK to a mailbox that never opens. So the lists are compared with the source.
 */
#[Group('critical')]
final class ImapFunctionsTest extends TestCase
{
    /** Signing in, the list of the folders, closing. */
    private const array SESSION = [[Server::class, 'authenticate'], [Connection::class, 'initMailboxNames'], [Connection::class, 'close']];

    /** Opening one folder and filing in it. */
    private const array FOLDER = [[ImapResource::class, 'initMailbox'], [ImapResource::class, 'isMailboxOpen'], [Mailbox::class, 'addMessage']];

    public function testTheWebRequestAndTheLimitCheckEveryFunctionTheyCall(): void
    {
        self::assertEqualsCanonicalizing(ImapFolderCheck::NEEDS, array_values(array_unique($this->calls($this->sources(ImapFolderCheck::class, ImapFunctions::class, PhpCommandLine::class)))));
        self::assertEqualsCanonicalizing(BlockedCall::NEEDS, array_values(array_unique($this->calls($this->sources(BlockedCall::class, ImapFunctions::class, PhpCommandLine::class)))));
    }

    public function testTheSessionOfTheWebChecksEveryFunctionItCalls(): void
    {
        $file = (string) new \ReflectionClass(ImapFolderSession::class)->getFileName();
        $calls = [...$this->calls($this->sources(ImapFolderSession::class, ImapFunctions::class, ImapFailure::class) . file_get_contents(\dirname($file) . '/imap-folders.php')), ...$this->ofLibrary(self::SESSION)];

        self::assertContains('getmypid', $calls, 'The search finds calls.');
        self::assertEqualsCanonicalizing(ImapFolderSession::NEEDS, array_values(array_unique($calls)));
    }

    public function testTheWorkerKnowsEveryFunctionThatFilingAndReadingCall(): void
    {
        $calls = $this->calls($this->sources(BlockedCall::class, PhpCommandLine::class, ImapConnection::class, ImapFunctions::class, ImapFailure::class, SharedMailServerState::class, ImapListing::class, InboundParts::class, DdeboerSentMailbox::class, DdeboerBounceMailbox::class, DdeboerIncomingMailbox::class));
        $calls = [...$calls, ...$this->ofLibrary([...self::SESSION, ...self::FOLDER])];

        self::assertContains('imap_reopen', $calls, 'The search finds calls.');
        self::assertContains('imap_append', $calls, 'The search finds calls of the library.');
        self::assertEqualsCanonicalizing(ImapRequirements::WORKER, array_values(array_unique($calls)));
    }

    public function testTheWatchingProcessChecksEveryFunctionItCalls(): void
    {
        $watch = new \ReflectionClass(BlockedCall::class);
        $source = $watch->getConstant('WATCH');
        self::assertIsString($source);

        self::assertEqualsCanonicalizing($watch->getConstant('WATCH_NEEDS'), array_values(array_diff($this->calls('<?php ' . $source), ['function_exists'])));
    }

    /**
     * @param list<string> $lacking
     * @param list<string> $names
     */
    #[TestWith([['imap_reopen'], ['imap_reopen']], 'one function')]
    #[TestWith([['imap_open', 'imap_reopen', 'usleep'], ['imap', 'usleep']], 'a whole extension')]
    #[TestWith([[], []], 'nothing')]
    public function testAnExtensionIsNamedOnlyWhenAllOfItIsMissing(array $lacking, array $names): void
    {
        self::assertSame($names, ImapFunctions::named(['imap_open', 'imap_reopen', 'usleep', 'fopen'], $lacking));
    }

    /**
     * What `app:mail:check` asks for, in a PHP that lacks a function which only filing and reading call.
     *
     * @param list<string> $missing
     */
    #[TestWith(['', []], 'nothing is missing')]
    #[TestWith(['imap_reopen,imap_append', ['imap_append', 'imap_reopen']], 'the folder cannot be opened')]
    #[TestWith(['imap_rfc822_parse_headers', ['imap_rfc822_parse_headers']], 'a header cannot be read')]
    public function testTheWorkerNamesWhatItLacks(string $switchedOff, array $missing): void
    {
        $program = <<<'PHP'
            require $argv[1];
            $requirements = new App\Core\Mail\Infrastructure\Imap\ImapRequirements(new App\Core\Mail\Infrastructure\Imap\BlockedCall(), new Symfony\Component\Cache\Adapter\ArrayAdapter(), new App\Tests\Support\MutableClock());
            echo json_encode($requirements->missingHere());
            PHP;
        $process = proc_open([PHP_BINARY, '-d', 'disable_functions=' . $switchedOff, '-r', $program, '--', __DIR__ . '/../../../vendor/autoload.php'], [1 => ['pipe', 'w'], 2 => ['null']], $pipes);
        self::assertIsResource($process);
        $answer = (string) stream_get_contents($pipes[1]);
        proc_close($process);

        self::assertSame($missing, json_decode($answer, true));
    }

    /** @param class-string ...$classes */
    private function sources(string ...$classes): string
    {
        return implode('', array_map(static fn (string $class): string => (string) file_get_contents((string) new \ReflectionClass($class)->getFileName()), $classes));
    }

    /**
     * @param list<array{class-string, string}> $methods
     *
     * @return list<string> the functions of the extension that these methods call
     */
    private function ofLibrary(array $methods): array
    {
        $source = '<?php ';

        foreach ($methods as [$class, $name]) {
            $method = new \ReflectionMethod($class, $name);
            $lines = file((string) $method->getFileName());
            self::assertIsArray($lines);
            $source .= implode('', \array_slice($lines, (int) $method->getStartLine(), (int) $method->getEndLine() - (int) $method->getStartLine()));
        }

        return array_values(array_filter($this->calls($source), static fn (string $call): bool => str_starts_with($call, 'imap_')));
    }

    /** @return list<string> the functions of PHP that this source calls */
    private function calls(string $source): array
    {
        $tokens = array_values(array_filter(\PhpToken::tokenize($source), static fn (\PhpToken $token): bool => !$token->isIgnorable()));
        $calls = [];

        foreach ($tokens as $at => $token) {
            $before = $tokens[$at - 1] ?? null;

            if ($token->is([T_STRING, T_NAME_FULLY_QUALIFIED]) && '(' === ($tokens[$at + 1]->text ?? '') && !($before?->is([T_OBJECT_OPERATOR, T_NULLSAFE_OBJECT_OPERATOR, T_DOUBLE_COLON, T_FUNCTION, T_NEW]) ?? false)) {
                $calls[] = ltrim($token->text, '\\');
            }
        }

        return array_values(array_filter(array_unique($calls), \function_exists(...)));
    }
}
