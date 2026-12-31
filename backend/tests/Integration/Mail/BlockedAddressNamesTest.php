<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Infrastructure\Scheduler\ForgetBlockedAddresses;
use App\Tests\Support\SampleRows;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** A block names an address only as long as the site has a reason to know it, and it blocks in either form (#2827). */
#[Group('critical')]
final class BlockedAddressNamesTest extends KernelTestCase
{
    use SampleRows;

    private const string ADDRESS = 'zelda.quist@example.org';

    /** @return iterable<string, array{bool, list<array{non-empty-string, array<string, bool|int|string|null>}>}> whether the block may name the address, and what else is there */
    public static function reasons(): iterable
    {
        $mine = self::ADDRESS;
        $wish = ['new_email' => $mine, 'accepted_at' => null, 'revoked_at' => null, 'expires_at' => '2999-01-01 00:00:00'];
        $mail = ['address' => $mine, 'status' => 'accepted', 'account_owner_id' => null];

        yield 'an account of today' => [true, [['app_user', ['email' => $mine, 'status' => 'active']]]];

        yield 'a registration that waits' => [true, [['app_user', ['email' => $mine, 'status' => 'pending']]]];

        yield 'an account in the trash' => [true, [['app_user', ['email' => $mine, 'status' => 'trash']]]];

        yield 'a new address that somebody can still confirm' => [true, [['invitation', $wish]]];

        // The links of the customer area are rows of the same table under the entry `account` (plan 31, R-31-35).
        yield 'a new address that a customer of the customer area can still confirm' => [true, [['invitation', ['entry' => 'account'] + $wish]]];

        // A customer has no address: a person of it has, and a contact detail can be one.
        $customer = ['customer', ['id' => 'customer', 'status' => 'active', 'default_billing_address_id' => null, 'default_shipping_address_id' => null, 'main_person_id' => null]];
        $person = ['customer_person', ['customer_id' => 'customer', 'email' => $mine]];
        $contact = ['customer_contact', ['customer_id' => 'customer', 'person_id' => null, 'kind' => 'email', 'value' => $mine]];

        yield 'a person of a customer' => [true, [$customer, $person]];

        yield 'only a contact detail of a customer' => [true, [$customer, $contact, ['mail_intent', ['account_owner_id' => 'somebody'] + $mail]]];

        yield 'a contact detail of another kind' => [false, [$customer, ['customer_contact', ['kind' => 'phone'] + $contact[1]]]];

        // The link of an invitation carries no address: the customer staff invited holds it.
        $invitation = ['entry' => 'account', 'purpose' => 'invite', 'new_email' => null] + $wish;

        yield 'an invited customer of the customer area' => [true, [$customer, $person, ['invitation', $invitation]]];

        yield 'an invitation whose customer has a corrected address by now' => [false, [$customer, ['customer_person', ['email' => 'zelda.new@example.org'] + $person[1]], ['invitation', $invitation], ['mail_intent', ['account_owner_id' => 'somebody'] + $mail]]];

        foreach (['pending' => 'waits', 'expired' => 'has expired and is still listed', 'trash' => 'lies in the trash'] as $status => $state) {
            // Its confirmation mail carries the registration as owner, so the mail alone is no reason.
            yield 'a registration of the customer area that ' . $state => [true, [['customer_registration', ['email' => $mine, 'pending_email' => 'pending' === $status ? $mine : null, 'status' => $status]], ['mail_intent', ['account_owner_id' => 'somebody'] + $mail]]];
        }

        yield 'a subscriber who has unsubscribed' => [true, [['newsletter_subscriber', ['email' => $mine, 'status' => 'unsubscribed']]]];

        yield 'only a mail, to a visitor' => [true, [['mail_intent', $mail]]];

        yield 'an account again, and a mail from before' => [true, [['app_user', ['email' => $mine, 'status' => 'active']], ['mail_intent', ['account_owner_id' => 'somebody'] + $mail]]];

        yield 'nothing' => [false, []];

        yield 'a new address that was never confirmed' => [false, [['invitation', ['expires_at' => '2031-01-01 00:00:00'] + $wish]]];

        yield 'a new address of the customer area that was never confirmed' => [false, [['invitation', ['entry' => 'account', 'expires_at' => '2031-01-01 00:00:00'] + $wish]]];

        yield 'a request of the customer area that sent no link, so it holds no address' => [false, [['invitation', ['entry' => 'account', 'new_email' => null] + $wish]]];

        yield 'only a mail to an account that has another address by now' => [false, [['mail_intent', ['account_owner_id' => 'somebody'] + $mail], ['mail_intent', $mail], ['app_user', ['email' => 'zelda.new@example.org', 'status' => 'active']]]];

        yield 'only what belongs to somebody else' => [false, [['app_user', ['email' => 'x' . $mine, 'status' => 'active']], ['customer_registration', ['email' => 'x' . $mine, 'pending_email' => null, 'status' => 'trash']], ['mail_intent', ['address' => $mine . '.example'] + $mail]]];
    }

    /** @param list<array{non-empty-string, array<string, bool|int|string|null>}> $rows */
    #[DataProvider('reasons')]
    public function testTheDailyTaskTakesTheAddressOutOfABlockWithoutAReason(bool $named, array $rows): void
    {
        foreach ($rows as [$table, $values]) {
            self::sample($this->db(), $table, $values);
        }
        $block = $this->block();
        $lifted = $this->block('2031-03-02 10:00:00', 'an administrator');
        $task = self::getContainer()->get(ForgetBlockedAddresses::class);

        foreach (['the first run', 'the second run'] as $run) {
            $task();
            $address = (string) $this->db()->fetchOne('SELECT address FROM mail_suppression WHERE id = ?', [$block], [ParameterType::STRING]);
            $named ? self::assertSame(self::ADDRESS, $address, $run) : self::assertMatchesRegularExpression('~^anonymized:[0-9a-f]{64}$~D', $address, $run);
            self::assertSame([$named ? self::ADDRESS : 'lifted:' . $lifted, 'an administrator'], array_values((array) $this->db()->fetchAssociative('SELECT address, lifted_by FROM mail_suppression WHERE id = ?', [$lifted], [ParameterType::STRING])), $run . ': who lifted a block stays.');
            self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed(self::ADDRESS), $run . ': no mail goes to this address.');
        }
    }

    private function block(?string $lifted = null, ?string $by = null): string
    {
        return (string) self::sample($this->db(), 'mail_suppression', ['address' => self::ADDRESS, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'lifted_at' => $lifted, 'lifted_by' => $by])['id'];
    }

    private function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
