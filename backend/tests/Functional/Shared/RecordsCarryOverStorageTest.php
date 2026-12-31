<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Infrastructure\Records\LeftBehind;
use App\Tests\Support\CarryOver;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

/**
 * One loop (#2600): every path that an export, an import or a replay behind it touches, times every object that can lie there instead.
 * The archive makes all three replays run. A foreign object keeps its content, its mode and its names, and a refusal changes nothing.
 */
#[Group('critical')]
final class RecordsCarryOverStorageTest extends ApiTestCase
{
    use CarryOver;
    use StaffAccounts;

    private const string CANARY = 'canary of a foreign object';
    private const string RECORDS = 'carry-over/records-20310301T100000Z-aaaaaa.bxr';
    private const string LOCK = 'mail/.snapshot.lock';

    private const array FOLDERS = ['mail', 'attachments', 'mail/2031', 'mail/2031/03', 'carry-over'];
    private const array OBJECTS = ['a link to a file', 'a link to a folder', 'a dangling link', 'a pipe', 'the other kind', 'a second name', 'an unreadable one', 'one that is open to others', 'one of another user'];
    private const array CLOSED = ['mail/deletions.jsonl', 'mail/newsletter-erasures.jsonl', 'mail/account-erasures.jsonl', 'carry-over'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    /** @var array<string, string> the content of every file of the healthy storage */
    private array $storage = [];

    /** @var list<string> private files of the erased persons, and what an interrupted import and an interrupted worker left of them */
    private array $private = [];

    protected function tearDown(): void
    {
        $this->unlock($this->root);
        new Filesystem()->remove($this->root);
        parent::tearDown();
    }

    public function testNoObjectInTheStorageLeadsAnExportToAForeignFile(): void
    {
        $this->oldSite();
        // The export writes a file of its own and never looks at an older one.
        $this->loop(['export --dry-run' => ['app:records:export', ['--dry-run' => true]], 'export' => ['app:records:export', []]], ignored: self::RECORDS);
    }

    public function testNoObjectInTheStorageLeadsAnImportOrAReplayToAForeignFile(): void
    {
        $this->oldSite();
        $file = ['file' => $this->root . '/' . self::RECORDS];
        $this->rebuild();
        $this->loop(['import --dry-run' => ['app:records:import', $file + ['--dry-run' => true]], 'import' => ['app:records:import', $file]]);

        // Without a foreign object every replay erases somebody, so the loop above really went through all of them.
        $this->place();
        [$status, $output] = $this->command('app:records:import', $file);
        self::assertSame(0, $status, $output);

        foreach (['deletions.jsonl', 'newsletter-erasures.jsonl', 'account-erasures.jsonl'] as $log) {
            self::assertStringContainsString('Erasure log ' . $log . ' replayed: 1 erased again.', $output);
        }
        self::assertSame([], array_values(array_filter($this->private, fn (string $path): bool => file_exists($this->root . '/' . $path))), 'the replays delete private files, too');
    }

    public function testWhatChangesWhileACommandWaitsForTheLockIsSeenToo(): void
    {
        $this->oldSite();
        $this->rebuild();
        $log = $this->root . '/mail/deletions.jsonl';

        foreach (['app:records:export' => [], 'app:records:import' => ['file' => $this->root . '/' . self::RECORDS]] as $command => $input) {
            $this->place();
            $process = $this->worker('rename("mail/deletions.jsonl", "foreign/log"); symlink($argv[1] . "/foreign/log", "mail/deletions.jsonl");');
            $before = $this->rowsOfAllTables();
            [$status, $output] = $this->command($command, $input);
            self::assertSame(0, $process->wait(), $process->getErrorOutput());
            self::assertSame(1, $status, $output);
            self::assertStringContainsString('A link lies where a private file belongs: ' . $log, $output);
            self::assertSame([$this->storage['mail/deletions.jsonl'], $before], [file_get_contents($this->root . '/foreign/log'), $this->rowsOfAllTables()]);
        }
    }

    public function testAnImportReadsTheFileThatItNamedAlsoWhenTheLinkAndTheFileChange(): void
    {
        $this->oldSite();
        $this->rebuild();
        $this->place();
        symlink($this->root . '/carry-over', $this->root . '/share');
        file_put_contents($this->root . '/foreign/' . basename(self::RECORDS), self::CANARY);
        $process = $this->worker('unlink("share"); symlink($argv[1] . "/foreign", "share"); rename("' . self::RECORDS . '", "foreign/moved"); file_put_contents("' . self::RECORDS . '", "' . self::CANARY . '");');
        [$status, $output] = $this->command('app:records:import', ['file' => $this->root . '/share/' . basename(self::RECORDS), '--delete-file' => true]);
        self::assertSame(0, $process->wait(), $process->getErrorOutput());
        self::assertSame(0, $status, $output);
        self::assertStringContainsString('Record file: ' . $this->root . '/' . self::RECORDS . "\n", $output);
        self::assertStringContainsString('The record file was not deleted: ' . $this->root . '/' . self::RECORDS . "\n", $output);
        self::assertStringEqualsFile($this->root . '/' . self::RECORDS, self::CANARY);
        self::assertStringEqualsFile($this->root . '/foreign/' . basename(self::RECORDS), self::CANARY);
        self::assertStringEqualsFile($this->root . '/foreign/moved', $this->storage[self::RECORDS]);
    }

    /** Another process that holds the lock of the mail storage, changes something in the folder of the test and lets go. */
    private function worker(string $change): Process
    {
        $process = new Process([\PHP_BINARY, '-r', 'chdir($argv[1]); $lock = fopen("mail/.snapshot.lock", "r+"); flock($lock, LOCK_EX); echo "locked"; sleep(1); ' . $change, $this->root]);
        $process->start();
        $process->waitUntil(static fn (string $type, string $output): bool => str_contains($output, 'locked'));

        return $process;
    }

    /**
     * @param array<string, array{string, array<string, bool|string>}> $commands
     * @param string|null                                              $ignored  a path that the commands leave alone
     */
    private function loop(array $commands, ?string $ignored = null): void
    {
        $gaps = [];

        // A command that opens a pipe waits for ever; the signal then ends the run instead of the pipeline.
        if (\function_exists('pcntl_alarm')) {
            pcntl_alarm(300);
        }

        foreach ([...self::FOLDERS, ...array_keys($this->storage)] as $path) {
            foreach (self::OBJECTS as $object) {
                foreach ($commands as $label => [$command, $input]) {
                    $this->place();

                    if (!$this->replace($path, $object)) {
                        continue;
                    }
                    $foreign = $this->look($this->root . '/foreign');
                    $before = [$this->look($this->root), $this->rowsOfAllTables()];
                    [$status, $output] = $this->command($command, $input);
                    // The import names the record file in any case; the path has to stand in the refusal.
                    $output = (string) preg_replace('/^Record file: .*$/m', '', $output);
                    $expected = $path === $ignored ? 0 : 1;
                    $problems = array_keys(array_filter([
                        'foreign object changed'       => $foreign !== $this->look($this->root . '/foreign'),
                        'went on'                      => 1 === $expected && 0 === $status,
                        'refused'                      => 0 === $expected && 0 !== $status,
                        'refused after a change'       => 1 === $expected && 0 !== $status && $before !== [$this->look($this->root), $this->rowsOfAllTables()],
                        'message without the path'     => 1 === $expected && 0 !== $status && !str_contains($output, $this->root . '/' . $path),
                        'message with foreign content' => str_contains($output, self::CANARY),
                    ]));

                    if ([] !== $problems) {
                        $gaps[] = $label . ', ' . $path . ', ' . $object . ': ' . implode(', ', $problems);
                    }

                    if (str_starts_with($label, 'import') && $before[1] !== $this->rowsOfAllTables()) {
                        $this->rebuild();
                    }
                }
            }
        }

        if (\function_exists('pcntl_alarm')) {
            pcntl_alarm(0);
        }
        self::assertSame([], $gaps);
    }

    /** Puts the object there; false when the case does not exist. */
    private function replace(string $path, string $object): bool
    {
        $target = $this->root . '/' . $path;
        $folder = \in_array($path, self::FOLDERS, true);

        $root = 0 === posix_geteuid();

        // A folder has one name only. Root can read everything, and only root can give a file to somebody else.
        $exists = match ($object) {
            'a second name'              => !$folder,
            'an unreadable one'          => !$root,
            'one that is open to others' => \in_array($path, self::CLOSED, true),
            'one of another user'        => $root,
            default                      => true,
        };

        if (!$exists || 'an unreadable one' === $object || 'one that is open to others' === $object || 'one of another user' === $object) {
            return $exists && ('one of another user' === $object ? chown($target, 65534) : chmod($target, 'an unreadable one' === $object ? 0 : ($folder ? 0755 : 0644)));
        }
        $files = new Filesystem();
        $foreign = $this->root . '/foreign/file';

        // What lies behind a link is a good file or a good folder, so only the way to it is wrong.
        if ($folder) {
            $files->rename($target, $this->root . '/foreign/folder');
            $files->dumpFile($foreign, self::CANARY);
        } else {
            $files->rename($target, $foreign);
            $files->dumpFile($this->root . '/foreign/folder/inside', self::CANARY);
        }

        if (self::LOCK === $path) {
            // The ledger of the enquiries sets the mode of its lock file.
            chmod($foreign, 0644);
        }

        return match ($object) {
            'a link to a file'   => symlink($foreign, $target),
            'a link to a folder' => symlink($this->root . '/foreign/folder', $target),
            'a dangling link'    => symlink($this->root . '/foreign/nothing', $target),
            'a pipe'             => posix_mkfifo($target, 0600),
            'a second name'      => link($foreign, $target),
            'the other kind'     => $folder ? false !== file_put_contents($target, self::CANARY) : mkdir($target, 0700) && false !== file_put_contents($target . '/inside', self::CANARY),
            default              => throw new \LogicException($object),
        };
    }

    /** The healthy storage of the installation. */
    private function place(): void
    {
        $this->unlock($this->root);
        new Filesystem()->remove($this->root);
        $previous = umask(0077);

        try {
            foreach (['foreign' => null] + $this->storage as $path => $content) {
                if (null === $content) {
                    mkdir($this->root . '/' . $path, 0700, true);
                } else {
                    @mkdir(\dirname($this->root . '/' . $path), 0700, true);
                    file_put_contents($this->root . '/' . $path, $content);
                }
            }
        } finally {
            umask($previous);
        }
        clearstatcache();
    }

    /** A site with one enquiry, one subscriber and one account that were erased after the archive was written. */
    private function oldSite(): void
    {
        $this->empty();
        $attachment = Uuid::v7()->toRfc4122();
        $mail = Uuid::v7()->toRfc4122();
        $enquiry = (string) self::sample(self::db(), 'contact_request', ['status' => 'new', 'prior_status' => null, 'assignee_id' => null, 'extra' => '{}'])['id'];
        self::sample(self::db(), 'contact_attachment', ['id' => $attachment, 'contact_id' => $enquiry]);
        $subscriber = (string) self::sample(self::db(), 'newsletter_subscriber', ['email' => 'late@example.org', 'status' => 'confirmed', 'restoration_status' => null])['id'];
        $account = self::staff('late-staff@example.org', 'trash');
        self::sample(self::db(), 'mail_intent', ['id' => $mail, 'occasion' => 'account_notice', 'account_owner_id' => $account, 'status' => 'accepted', 'created_at' => '2031-03-01 10:00:00', 'snapshot_path' => '2031/03/' . $mail . '.eml']);
        $this->private = ['attachments/' . $attachment, 'mail/2031/03/' . $mail . '.eml', 'mail/2031/03/' . $mail . '.eml.json', 'attachments/' . $attachment . '.carry-0123456789abcdef', 'mail/2031/03/.mail-' . $mail . '-aB3xY9'];

        foreach ($this->private as $path) {
            new Filesystem()->dumpFile($this->root . '/' . $path, 'private content');
        }
        $container = self::getContainer();
        $contact = $container->get(FilesystemContactDeletionLedger::class);
        $newsletter = $container->get(FilesystemNewsletterErasureLedger::class);
        $at = new \DateTimeImmutable('2031-03-02 10:00:00');
        // Two logs are older in the archive than on the volume, the third is not in the archive at all.
        $contact->markCommitted($contact->beginDeletion(Uuid::v7()->toRfc4122(), $at));
        $newsletter->record(Uuid::v7()->toRfc4122(), $at);
        rename((string) $this->export()->path, $this->root . '/' . self::RECORDS);
        $contact->markCommitted($contact->beginDeletion($enquiry, $at));
        $newsletter->record($subscriber, $at);
        $container->get(FilesystemAccountErasureLedger::class)->record($account, $at);

        foreach ([...$this->private, 'mail/deletions.jsonl', 'mail/newsletter-erasures.jsonl', 'mail/account-erasures.jsonl', self::LOCK, self::RECORDS] as $path) {
            $this->storage[$path] = (string) file_get_contents($this->root . '/' . $path);
        }
    }

    /**
     * @param array<string, bool|string> $input
     *
     * @return array{int, string}
     */
    private function command(string $name, array $input): array
    {
        $tester = new CommandTester(new Application(self::$kernel ?? throw new \LogicException('No kernel.'))->find($name));

        return [$tester->execute($input), $tester->getDisplay()];
    }

    /** @return array<string, string> kind, mode, number of names and content of everything below */
    private function look(string $folder): array
    {
        clearstatcache();
        $seen = [];

        foreach ((array) @scandir($folder) as $name) {
            $path = $folder . '/' . $name;

            if (\in_array($name, ['.', '..', false], true)) {
                continue;
            }
            $about = lstat($path);
            self::assertIsArray($about);
            $kind = filetype($path);
            $readable = is_readable($path);
            $seen[$path] = $kind . ' ' . decoct($about['mode'] & 0777) . ' ' . ('file' === $kind ? $about['nlink'] : '') . ' ' . match (true) {
                'link' === $kind              => readlink($path),
                'file' === $kind && $readable => file_get_contents($path),
                default                       => '',
            };
            $seen += 'dir' === $kind && $readable ? $this->look($path) : [];
        }

        return $seen;
    }

    private function rowsOfAllTables(): string
    {
        $hash = hash_init('sha256');

        foreach (self::getContainer()->get(LeftBehind::class)->tables() as $table) {
            $rows = array_map(serialize(...), self::db()->fetchAllAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)));
            sort($rows);
            hash_update($hash, $table . implode("\n", $rows));
        }

        return hash_final($hash);
    }

    private function unlock(string $folder): void
    {
        foreach (self::FOLDERS as $path) {
            if ('dir' === @filetype($folder . '/' . $path)) {
                chmod($folder . '/' . $path, 0700);
            }
        }
    }
}
