<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use App\Core\Contact\Application\ContactAttachmentOwner;
use App\Core\Contact\Application\ContactAttachmentPolicy;
use App\Core\Contact\Application\ContactAttachmentRefused;
use App\Core\Contact\Application\ReceiveContactAttachment;
use App\Core\Contact\Infrastructure\Persistence\DoctrineContactAttachments;
use App\Core\Contact\Infrastructure\Scheduler\PurgeContactAttachments;
use App\Core\Contact\Infrastructure\Storage\LocalContactAttachmentFiles;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\FormTokenHelpers;
use App\Tests\Unit\Media\DocumentCheckTest;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;
use Symfony\Component\Uid\Uuid;

/**
 * The upload step against a storage of its own (#1027): refusals leave the directory empty, a stored file is private and
 * named by its ID, unclaimed uploads expire together with their files, and a file without a row is swept. The directory is
 * per test, so the assertions list it freely; the shared `var/media` tree is never touched.
 */
#[Group('critical')]
final class ReceiveContactAttachmentTest extends KernelTestCase
{
    use FormTokenHelpers;

    private string $storage = '';
    private string $scratch = '';

    protected function setUp(): void
    {
        self::bootKernel();
        $base = realpath(sys_get_temp_dir()) . '/contact-attachment-' . bin2hex(random_bytes(6));
        $this->storage = $base . '/stored';
        $this->scratch = $base . '/upload';
        new Filesystem()->mkdir($this->scratch);
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove(\dirname($this->storage));
        parent::tearDown();
    }

    /** @return iterable<string, array{string, string, string}> */
    public static function refusals(): iterable
    {
        yield 'html renamed pdf' => ['<!doctype html><script>alert(1)</script>', 'plan.pdf', ContactAttachmentRefused::INVALID];

        yield 'html before the pdf header' => ["<html></html>\n" . DocumentCheckTest::pdf(), 'plan.pdf', ContactAttachmentRefused::INVALID];

        yield 'pdf under another extension' => [DocumentCheckTest::pdf(), 'plan.html', ContactAttachmentRefused::INVALID];

        yield 'junk over the size limit' => [str_repeat('A', 65537), 'plan.pdf', ContactAttachmentRefused::TOO_LARGE];
    }

    #[DataProvider('refusals')]
    public function testARefusedFileLeavesNeitherARowNorAFile(string $content, string $name, string $reason): void
    {
        try {
            $this->receiveFile($content, $name);
            self::fail('The file must be refused.');
        } catch (ContactAttachmentRefused $refused) {
            self::assertSame($reason, $refused->reason, 'The size is judged before the content.');
        }
        self::assertSame([], $this->stored());
        self::assertSame(0, $this->rows());
    }

    public function testAStoredFileIsPrivateNamedByItsIdAndKnownOnlyByTheHashOfItsToken(): void
    {
        $received = $this->receiveFile(DocumentCheckTest::pdf(), "<b>Window</b> list\u{202E}.pdf");

        self::assertSame('Window list.pdf', $received->name, 'No markup and no right-to-left override in a name.');
        $row = $this->connection()->fetchAssociative('SELECT * FROM contact_attachment');
        self::assertIsArray($row);
        self::assertSame(hash('sha256', $received->token), $row['token_hash']);
        self::assertSame([(string) $row['id']], $this->stored(), 'The file name is the generated ID.');
        $path = $this->storage . '/' . $row['id'];
        self::assertSame('0600', substr(\sprintf('%o', fileperms($path)), -4));
        self::assertSame('0700', substr(\sprintf('%o', fileperms($this->storage)), -4));
        self::assertSame(DocumentCheckTest::pdf(), file_get_contents($path));
    }

    public function testUnclaimedUploadsExpireWithTheirFilesAndClaimedOnesStay(): void
    {
        $kept = $this->receiveFile(DocumentCheckTest::pdf('% kept' . "\n"), 'kept.pdf');
        $expired = $this->receiveFile(DocumentCheckTest::pdf('% expired' . "\n"), 'expired.pdf');
        $owner = self::getContainer()->get(ContactAttachmentOwner::class)->of('127.0.0.1', self::now() - 60);
        $clock = self::getContainer()->get(Clock::class)->now();
        $this->attachments()->claim([$kept->token], $owner, Uuid::v7()->toRfc4122(), $clock->modify('-1 hour'));
        $orphan = Uuid::v7()->toRfc4122();
        file_put_contents($this->storage . '/' . $orphan, 'left over after a crash');
        touch($this->storage . '/' . $orphan, $clock->getTimestamp() - 7200);
        $stranger = $this->storage . '/not-an-id';
        file_put_contents($stranger, 'a file this code never wrote');
        touch($stranger, $clock->getTimestamp() - 7200);
        self::assertCount(4, $this->stored(true));

        // Everything created before the instant goes unless a request claimed it.
        self::assertSame(1, $this->attachments()->purge($clock->modify('+1 minute')));

        $remaining = $this->connection()->fetchFirstColumn('SELECT name FROM contact_attachment');
        self::assertSame(['kept.pdf'], $remaining);
        self::assertCount(2, $this->stored(true), 'Only the claimed file and the stranger remain: the expired upload and the orphan are swept, files this code did not write are left alone.');
        self::assertContains('not-an-id', $this->stored(true));
        self::assertNotNull($this->files()->path((string) $this->connection()->fetchOne('SELECT id FROM contact_attachment')));
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM contact_attachment WHERE token_hash = ?', [hash('sha256', $expired->token)]));
    }

    public function testTheHourlyTaskKeepsAPendingUploadInsideItsWindowAndRemovesOneBeyondIt(): void
    {
        self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class)->save('contact', false);
        self::assertSame(7200, ReceiveContactAttachment::PENDING_SECONDS, 'The window of an unclaimed upload is the lifetime of the form token.');
        $young = $this->receiveFile(DocumentCheckTest::pdf('% young' . "\n"), 'young.pdf');
        $old = $this->receiveFile(DocumentCheckTest::pdf('% old' . "\n"), 'old.pdf');
        $now = self::getContainer()->get(Clock::class)->now();
        $this->connection()->executeStatement('UPDATE contact_attachment SET created_at = ? WHERE name = ?', [$now->modify('-7201 seconds')->format('Y-m-d H:i:s'), 'old.pdf']);
        $this->connection()->executeStatement('UPDATE contact_attachment SET created_at = ? WHERE name = ?', [$now->modify('-7199 seconds')->format('Y-m-d H:i:s'), 'young.pdf']);

        $task = new PurgeContactAttachments($this->attachments(), self::getContainer()->get(Clock::class), new NullLogger());

        self::assertSame(1, $task());
        self::assertSame(['young.pdf'], $this->connection()->fetchFirstColumn('SELECT name FROM contact_attachment'));
        self::assertCount(1, $this->stored(), 'The file of the upload inside its window stays.');
        self::assertNotSame($young->token, $old->token);
    }

    public function testRemovingARequestsAttachmentsDeletesTheFilesOnlyAfterTheCommit(): void
    {
        [$contactId, $id] = $this->claimedFile();
        self::getContainer()->get(Transaction::class)->run(function () use ($contactId, $id): void {
            $this->attachments()->removeForContact($contactId);
            self::assertNotNull($this->files()->path($id), 'The file waits for the commit.');
        });

        self::assertSame(0, $this->rows());
        self::assertNull($this->files()->path($id));
    }

    public function testARolledBackDeletionKeepsTheFile(): void
    {
        [$contactId, $id] = $this->claimedFile();
        $transaction = self::getContainer()->get(Transaction::class);

        try {
            $transaction->run(function () use ($contactId, $id): never {
                $this->attachments()->removeForContact($contactId);
                self::assertNotNull($this->files()->path($id), 'Inside the transaction the file is still there.');

                throw new \RuntimeException('rolled back');
            });
        } catch (\RuntimeException) {
        }
        self::assertSame(1, $this->rows());
        self::assertNotNull($this->files()->path($id), 'A rolled-back deletion keeps the file.');
    }

    public function testStorageThatCannotHoldTheFileRefusesBeforeAnythingIsCopied(): void
    {
        $path = $this->scratch . '/plan.pdf';
        file_put_contents($path, DocumentCheckTest::pdf());

        try {
            ($this->receive(PHP_INT_MAX >> 1))('127.0.0.1', '', $this->token(), $path, (int) filesize($path), 'plan.pdf');
            self::fail('A full disk must refuse.');
        } catch (Rejected $rejected) {
            self::assertSame(Rejection::RateLimited, $rejected->reason);
        }
        self::assertSame([], $this->stored());
        self::assertSame(0, $this->rows());
    }

    public function testANameNeverCarriesAPathMarkupOrControlCharacters(): void
    {
        $canary = "..\\..\\etc/<script>alert(1)</script>pass\0wd\r\nX-Injected: 1\u{202E}.pdf";
        $name = ReceiveContactAttachment::name($canary);

        self::assertSame('alert(1)passwdX-Injected: 1.pdf', $name, 'Tags, path segments, NUL, CR, LF and the override are gone; what remains is plain text for a template to escape.');
        self::assertSame('attachment', ReceiveContactAttachment::name('../'));
        self::assertSame('attachment', ReceiveContactAttachment::name("\u{202E}"));
        self::assertSame(255, mb_strlen(ReceiveContactAttachment::name(str_repeat('é', 400))));
        self::assertSame(255, mb_strlen(ReceiveContactAttachment::name(str_repeat('a', 5_000_000) . '.pdf')), 'A huge name is cut before any sanitizing looks at it.');
    }

    private function files(int $reserve = 0): LocalContactAttachmentFiles
    {
        return new LocalContactAttachmentFiles($this->storage, $reserve);
    }

    private function policy(): ContactAttachmentPolicy
    {
        return self::getContainer()->get(ContactAttachmentPolicy::class);
    }

    private function attachments(): DoctrineContactAttachments
    {
        $container = self::getContainer();

        return new DoctrineContactAttachments($container->get(EntityManagerInterface::class), $this->files(), $container->get(Transaction::class));
    }

    private function receive(int $reserve = 0): ReceiveContactAttachment
    {
        $container = self::getContainer();
        $limiter = $container->get('limiter.contact_attachment');
        self::assertInstanceOf(RateLimiterFactoryInterface::class, $limiter);

        return new ReceiveContactAttachment($this->policy(), $this->attachments(), $this->files($reserve), $container->get(ContactAttachmentOwner::class), $container->get(FormTokens::class), $container->get(ClientKey::class), $container->get(Clock::class), $container->get(MediaWriteLock::class), $limiter);
    }

    /** @return array{string, string} the request and the attachment, claimed by the form session of `token()` */
    private function claimedFile(): array
    {
        $upload = $this->receiveFile(DocumentCheckTest::pdf(), 'plan.pdf');
        $contactId = Uuid::v7()->toRfc4122();
        $owner = self::getContainer()->get(ContactAttachmentOwner::class)->of('127.0.0.1', self::now() - 60);
        $this->attachments()->claim([$upload->token], $owner, $contactId, self::getContainer()->get(Clock::class)->now()->modify('-1 hour'));

        return [$contactId, (string) $this->connection()->fetchOne('SELECT id FROM contact_attachment')];
    }

    private function receiveFile(string $content, string $name): \App\Core\Contact\Application\ReceivedAttachment
    {
        $path = $this->scratch . '/' . bin2hex(random_bytes(4));
        file_put_contents($path, $content);

        return ($this->receive())('127.0.0.1', '', $this->token(), $path, (int) filesize($path), $name);
    }

    /** @return array<string, string> the token fields as a multipart body carries them */
    private function token(): array
    {
        return array_map(strval(...), self::forge(self::now() - 60, self::now() - 60));
    }

    /** @return list<string> the file names in the storage of this test */
    private function stored(bool $all = false): array
    {
        if (!is_dir($this->storage)) {
            return [];
        }
        $names = [];

        foreach (new \FilesystemIterator($this->storage) as $file) {
            $names[] = basename((string) $file);
        }
        sort($names);

        return $all ? $names : array_values(array_filter($names, static fn (string $name): bool => Uuid::isValid($name)));
    }

    private function rows(): int
    {
        return (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM contact_attachment');
    }

    private function connection(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
