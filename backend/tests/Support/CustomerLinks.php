<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Application\CustomerResetRequested;
use App\Core\CustomerAccount\Application\SendCustomerReset;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use Doctrine\DBAL\Connection;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;
use Symfony\Component\Messenger\Stamp\TransportMessageIdStamp;
use Symfony\Component\Messenger\Transport\Receiver\ListableReceiverInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The links that lead a customer to a password (#2513): the five requests of a visitor, the worker's half of "forgot
 * password", the staff actions on an account, and stored links. Needs `CustomerRegistrations` and `StaffAccounts`.
 */
trait CustomerLinks
{
    private const string ADMIN_CUSTOMERS = '/api/admin/customers/';

    /** @param array<string, mixed> $override */
    private static function customerForgot(Client $client, string $email, array $override = [], string $from = '198.51.100.7'): ResponseInterface
    {
        return self::registrationPost($client, '/api/customer/password/forgot', 'account-forgot', $override + ['email' => $email], $from);
    }

    private static function customerResetCheck(Client $client, string $token, string $from = '198.51.100.7'): ResponseInterface
    {
        return self::registrationPost($client, '/api/customer/password/check', 'account-reset', ['token' => $token], $from);
    }

    private static function customerReset(Client $client, string $token, ?string $password = self::NEW_CUSTOMER_PASSWORD, string $from = '198.51.100.7'): ResponseInterface
    {
        return self::registrationPost($client, '/api/customer/password/reset', 'account-reset', ['token' => $token, 'password' => $password], $from);
    }

    private static function invitationCheck(Client $client, string $token, string $from = '198.51.100.7'): ResponseInterface
    {
        return self::registrationPost($client, '/api/customer/invitation/check', 'invite', ['token' => $token], $from);
    }

    private static function invitationAccept(Client $client, string $token, ?string $password = self::NEW_CUSTOMER_PASSWORD, string $from = '198.51.100.7'): ResponseInterface
    {
        return self::registrationPost($client, '/api/customer/invitation/accept', 'invite', ['token' => $token, 'password' => $password], $from);
    }

    /**
     * The waiting requests in their order, taken from the queue and handled as the worker does. They are listed, not
     * polled: once empty, the transport of PostgreSQL waits for a notification, and that needs a commit no test makes.
     *
     * @return list<CustomerResetRequested>
     */
    private static function handleResetRequests(): array
    {
        $transport = self::getContainer()->get('messenger.transport.async');
        self::assertInstanceOf(ListableReceiverInterface::class, $transport);
        $waiting = array_filter([...$transport->all()], static fn (Envelope $envelope): bool => $envelope->getMessage() instanceof CustomerResetRequested);
        usort($waiting, static fn (Envelope $a, Envelope $b): int => (int) $a->last(TransportMessageIdStamp::class)?->getId() <=> (int) $b->last(TransportMessageIdStamp::class)?->getId());
        $handled = [];

        foreach ($waiting as $envelope) {
            $message = $envelope->getMessage();
            self::assertInstanceOf(CustomerResetRequested::class, $message);
            (self::getContainer()->get(SendCustomerReset::class))($message);
            $transport->ack($envelope);
            $handled[] = $message;
        }

        return $handled;
    }

    /**
     * Sends a queued mail as the worker does; the guards decide at that moment.
     *
     * @return list<?string> status and reason
     */
    private static function deliver(MailIntent $mail): array
    {
        (self::getContainer()->get(SendMailIntentHandler::class))(new SendMailIntent($mail->id));

        $row = (array) self::getContainer()->get(Connection::class)->fetchAssociative('SELECT status, failure_reason FROM mail_intent WHERE id = ?', [$mail->id]);

        return array_map(static fn (mixed $value): ?string => \is_string($value) ? $value : null, array_values($row));
    }

    /**
     * The same until the worker gives up: a server that refuses is asked again.
     *
     * @return list<?string> status and reason
     */
    private static function deliverToTheEnd(MailIntent $mail): array
    {
        for ($attempt = 1; $attempt < MailIntent::MAX_ATTEMPTS; ++$attempt) {
            try {
                return self::deliver($mail);
            } catch (RecoverableMessageHandlingException) {
                continue;
            }
        }

        try {
            return self::deliver($mail);
        } catch (UnrecoverableMessageHandlingException) {
            return array_map(strval(...), array_values((array) self::getContainer()->get(Connection::class)->fetchAssociative('SELECT status, failure_reason FROM mail_intent WHERE id = ?', [$mail->id])));
        }
    }

    /** The main person of a customer in the path of an action on an account (R-31-138); nobody's id for an unknown customer. */
    private static function mainOf(string $customerId): string
    {
        $person = self::getContainer()->get(Connection::class)->fetchOne('SELECT main_person_id FROM customer WHERE id = ?', [$customerId]);

        return $customerId . '/persons/' . (\is_string($person) ? $person : Uuid::v7()->toRfc4122());
    }

    /**
     * A staff action on customers, as the administration sends it.
     *
     * @param array<string, mixed> $body
     */
    private static function staffPost(Client $client, string $action, array $body): ResponseInterface
    {
        return $client->request('POST', self::ADMIN_CUSTOMERS . $action, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    /**
     * A stored link of the customer area, issued at ten o'clock on the fourth of March.
     *
     * @return string the raw token
     */
    private static function linkOf(string $accountId, LinkPurpose $purpose, int $securityVersion = 1, string $entry = 'account', ?string $newEmail = null): string
    {
        $token = self::getContainer()->get(LinkTokens::class)->issue($purpose, new \DateTimeImmutable('2031-03-04 10:00:00'));
        $row = ['id' => Uuid::v7()->toRfc4122(), 'user_id' => $accountId, 'entry' => $entry, 'token_hash' => $token->hash, 'expires_at' => $token->expiresAt->format('Y-m-d H:i:s'), 'security_version' => $securityVersion, 'created_at' => '2031-03-04 09:00:00'];
        $db = self::getContainer()->get(Connection::class);
        LinkPurpose::Reset === $purpose ? $db->insert('password_reset_request', $row) : $db->insert('invitation', $row + ['purpose' => $purpose->value, 'new_email' => $newEmail]);

        return $token->raw;
    }

    /** @return list<string> the open links of an account: the purpose of each */
    private static function openLinks(string $accountId): array
    {
        $db = self::getContainer()->get(Connection::class);
        $purposes = array_map(strval(...), $db->fetchFirstColumn('SELECT purpose FROM invitation WHERE user_id = ? AND accepted_at IS NULL AND revoked_at IS NULL ORDER BY purpose', [$accountId]));

        return [...$purposes, ...array_map(static fn (): string => 'reset', $db->fetchFirstColumn('SELECT id FROM password_reset_request WHERE user_id = ? AND used_at IS NULL', [$accountId]))];
    }

    /**
     * @param list<string> $more
     *
     * @return array<string, list<array<string, mixed>>> every row these actions could touch
     */
    private static function everything(array $more = []): array
    {
        $rows = [];

        foreach (['customer', 'customer_person', 'customer_contact', 'customer_account', 'customer_registration', 'customer_session', 'remember_device', 'mail_intent', 'reset_mail_record', 'invitation', 'password_reset_request', 'app_user', ...$more] as $table) {
            $rows[$table] = array_map(
                static fn (array $row): array => array_map(static fn (mixed $value): mixed => \is_resource($value) ? stream_get_contents($value) : $value, $row),
                self::getContainer()->get(Connection::class)->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1'),
            );
        }

        return $rows;
    }

    /** Leaves the session of the signed-in staff member as "stay signed in" restores it: without a fresh password. */
    private static function rememberedOnly(Client $client): void
    {
        $session = $client->getKernelBrowser()->getSession() ?? throw new \LogicException('Staff are signed in first.');
        $token = unserialize((string) $session->get('_security_staff'));
        self::assertInstanceOf(\Symfony\Component\Security\Core\Authentication\Token\TokenInterface::class, $token);
        $user = $token->getUser() ?? throw new \LogicException('The session holds the staff member.');
        $session->set('_security_staff', serialize(new \Symfony\Component\Security\Core\Authentication\Token\RememberMeToken($user, 'staff')));
        $session->save();
    }

    private static function assertNeutral(ResponseInterface $response): void
    {
        $problem = $response->toArray(false);
        self::assertSame([410, 'link_invalid'], [$response->getStatusCode(), $problem['code']]);
        self::assertArrayNotHasKey('violations', $problem);
        self::assertStringNotContainsString('@', $response->getContent(false));
    }
}
