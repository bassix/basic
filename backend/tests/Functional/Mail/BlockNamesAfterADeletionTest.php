<?php

declare(strict_types=1);

namespace App\Tests\Functional\Mail;

use App\Core\Comment\Infrastructure\Persistence\EraseCommentData;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Infrastructure\IdentityContactAssignmentNotice;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\People;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\SampleRows;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/** Staff delete one record of a person for good: a block of the address keeps its name while the site has another reason to know it (#2848). */
#[Group('critical')]
final class BlockNamesAfterADeletionTest extends KernelTestCase
{
    use SampleRows;

    private const string ADDRESS = 'zelda.quist@example.org';

    /** @return iterable<string, array{bool, ?array{non-empty-string, array<string, ?string>}}> whether the block keeps the name, and who else has the address */
    public static function others(): iterable
    {
        yield 'a subscriber' => [true, ['newsletter_subscriber', ['email' => self::ADDRESS, 'status' => 'confirmed']]];

        yield 'a customer' => [true, ['customer', ['email' => self::ADDRESS]]];

        yield 'an account' => [true, ['app_user', ['email' => self::ADDRESS, 'status' => 'active']]];

        yield 'another request, whose confirmation is in the outbox' => [true, ['mail_intent', ['occasion' => 'contact-confirmation', 'role' => 'visitor', 'address' => self::ADDRESS, 'account_owner_id' => null, 'status' => 'accepted', 'snapshot_path' => null]]];

        yield 'nobody' => [false, null];
    }

    /** @param ?array{non-empty-string, array<string, ?string>} $other */
    #[DataProvider('others')]
    public function testAContactRequest(bool $named, ?array $other): void
    {
        $request = $this->request();
        $this->mail('contact-confirmation', $request, 'visitor', 'Zelda.Quist@example.org');
        $this->assertBlocks($named, $other, function () use ($request): void {
            $this->delete($request);
        });
    }

    /** @param ?array{non-empty-string, array<string, ?string>} $other */
    #[DataProvider('others')]
    public function testAComment(bool $named, ?array $other): void
    {
        $comment = (string) self::sample($this->db(), 'post_comment', ['author_kind' => 'visitor', 'author_email' => 'Zelda.Quist@example.org', 'account_id' => null, 'parent_id' => null, 'status' => 'trash', 'locale' => 'en'])['id'];
        $this->mail('comment-notification', $comment, 'operator', 'moderation@example.org');
        $this->assertBlocks($named, $other, static function () use ($comment): void {
            self::assertTrue(self::getContainer()->get(EraseCommentData::class)->erase('comments', 'comments', $comment));
        });
    }

    /** @return iterable<string, array{bool, ?array{non-empty-string, array<string, ?string>}}> an address belongs to one subscriber and to one customer at most */
    public static function othersThanASubscriber(): iterable
    {
        yield from array_filter([...self::others()], static fn (array $case): bool => 'newsletter_subscriber' !== ($case[1][0] ?? null));
    }

    /** @param ?array{non-empty-string, array<string, ?string>} $other */
    #[DataProvider('othersThanASubscriber')]
    public function testASubscriber(bool $named, ?array $other): void
    {
        self::sample($this->db(), 'newsletter_subscriber', ['email' => self::ADDRESS, 'status' => 'unsubscribed', 'restoration_status' => null]);
        $this->assertBlocks($named, $other, function (): void {
            self::getContainer()->get(EraseSubscriber::class)->erase('Zelda.Quist@example.org');
            self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'));
        });
    }

    /** @return iterable<string, array{bool, ?array{non-empty-string, array<string, ?string>}}> */
    public static function othersThanACustomer(): iterable
    {
        yield from array_filter([...self::others()], static fn (array $case): bool => 'customer' !== ($case[1][0] ?? null));
    }

    /** @param ?array{non-empty-string, array<string, ?string>} $other */
    #[DataProvider('othersThanACustomer')]
    public function testACustomerOfThePersonModel(bool $named, ?array $other): void
    {
        $customer = new CustomerId(self::customerSample(self::ADDRESS, 'trash')['customer']);
        $this->assertBlocks($named, $other, static function () use ($customer): void {
            self::getContainer()->get(Transaction::class)->runWriting(static fn () => self::getContainer()->get(People::class)->erase($customer));
        });
    }

    /** The mail about a request names a colleague as well, who is still there. */
    public function testTheColleagueWhoTookTheRequest(): void
    {
        $request = $this->request();
        $assignment = (string) self::sample($this->db(), 'contact_activity', ['contact_id' => $request, 'kind' => 'assignment', 'message' => null, 'author_id' => null])['id'];
        $this->mail(IdentityContactAssignmentNotice::OCCASION, $assignment, 'staff', self::ADDRESS);
        $this->assertBlocks(true, ['app_user', ['email' => self::ADDRESS, 'status' => 'active']], function () use ($request): void {
            $this->delete($request);
        });
    }

    /**
     * @param ?array{non-empty-string, array<string, ?string>} $other
     * @param \Closure(): void                                 $delete
     */
    private function assertBlocks(bool $named, ?array $other, \Closure $delete): void
    {
        if (null !== $other) {
            'customer' === $other[0] ? self::customerSample(self::ADDRESS, 'trash') : self::sample($this->db(), ...$other);
        }
        $block = $this->block(self::ADDRESS);
        $lifted = $this->block(self::ADDRESS, '2031-03-02 10:00:00');
        $neighbour = $this->block('neighbour@example.org');
        $delete();
        $blocks = $this->db()->fetchAllKeyValue('SELECT id, address FROM mail_suppression');
        self::assertSame('neighbour@example.org', $blocks[$neighbour]);
        self::assertSame($named ? self::ADDRESS : null, $blocks[$lifted] ?? null, 'The history of a lifted block goes with the name.');
        $named ? self::assertSame(self::ADDRESS, $blocks[$block]) : self::assertMatchesRegularExpression('~^anonymized:[0-9a-f]{64}$~D', (string) $blocks[$block]);
        self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed(self::ADDRESS), 'No mail goes to this address.');
    }

    private function request(): string
    {
        return (string) self::sample($this->db(), 'contact_request', ['email' => 'Zelda.Quist@example.org', 'status' => 'trash', 'prior_status' => 'new', 'locale' => 'en'])['id'];
    }

    private function delete(string $id): void
    {
        $requests = self::getContainer()->get(ContactRequests::class);
        $request = $requests->get($id);
        self::assertInstanceOf(ContactRequest::class, $request);
        $requests->remove($request);
        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM contact_request WHERE id = ?', [$id]));
    }

    private function mail(string $occasion, string $record, string $role, string $address): void
    {
        self::sample($this->db(), 'mail_intent', ['occasion' => $occasion, 'record_id' => $record, 'role' => $role, 'address' => $address, 'account_owner_id' => null, 'status' => 'accepted', 'snapshot_path' => null]);
    }

    private function block(string $address, ?string $lifted = null): string
    {
        $id = Uuid::v7()->toRfc4122();
        $this->db()->insert('mail_suppression', ['id' => $id, 'address' => $address, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-01 10:00:00', 'lifted_at' => $lifted, 'lifted_by' => null === $lifted ? null : 'an administrator']);

        return $id;
    }

    private function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
