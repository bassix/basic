<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Site\Application\SiteRepository;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** Registrations of the customer area (#2512): stored rows, the three requests of a visitor and the link of a mail. */
trait CustomerRegistrations
{
    private const string NEW_CUSTOMER_PASSWORD = 'a long sentence only she knows';

    private static function registrationMode(string $mode): void
    {
        $site = self::getContainer()->get(SiteRepository::class);
        $settings = $site->settings() ?? throw new \LogicException('The settings are seeded first.');
        $settings->changeRegistration($mode);
        $site->saveSettings($settings);
    }

    /**
     * A stored registration, as the use cases leave it behind.
     *
     * @param 'pending'|'expired'|'trash' $status
     * @param ?string                     $expires the end of the link; 48 hours after the beginning without it
     *
     * @return string its id
     */
    private static function registrationOf(string $email, string $status = 'pending', string $since = '2031-03-04 09:00:00', int $generation = 1, ?string $firstName = 'Rita', ?string $expires = null): string
    {
        $id = Uuid::v7()->toRfc4122();
        $pending = 'pending' === $status;
        self::getContainer()->get(Connection::class)->insert('customer_registration', [
            'id'            => $id,
            'email'         => $email,
            'pending_email' => $pending ? $email : null,
            'first_name'    => $firstName,
            'last_name'     => 'Registrant',
            'locale'        => 'en',
            'status'        => $status,
            'generation'    => $generation,
            'token_hash'    => $pending ? hash('sha256', $id) : null,
            'expires_at'    => $pending ? new \DateTimeImmutable($expires ?? $since . ' +48 hours')->format('Y-m-d H:i:s') : null,
            'pending_since' => $since,
            'created_at'    => $since,
        ]);

        return $id;
    }

    /** @return array<string, mixed>|null */
    private static function registrationRow(string $id): ?array
    {
        $row = self::getContainer()->get(Connection::class)->fetchAssociative('SELECT * FROM customer_registration WHERE id = ?', [$id]);

        return false === $row ? null : $row;
    }

    /** @param array<string, mixed> $override body members to replace or add; null values stay in the body */
    private static function customerRegister(Client $client, string $email, array $override = [], string $from = '198.51.100.7'): ResponseInterface
    {
        return self::registrationPost($client, '/api/customer/register', 'register', $override + ['email' => $email, 'locale' => 'en'], $from);
    }

    /** @param array<string, mixed> $details what the holder says about themselves */
    private static function customerConfirm(Client $client, string $token, ?string $password = self::NEW_CUSTOMER_PASSWORD, string $from = '198.51.100.7', array $details = []): ResponseInterface
    {
        return self::registrationPost($client, '/api/customer/confirm', 'confirm', ['token' => $token, 'password' => $password] + $details, $from);
    }

    private static function customerConfirmCheck(Client $client, string $token, string $from = '198.51.100.7'): ResponseInterface
    {
        return self::registrationPost($client, '/api/customer/confirm/check', 'confirm', ['token' => $token], $from);
    }

    /** @param array<string, mixed> $body */
    private static function registrationPost(Client $client, string $path, string $purpose, array $body, string $from = '198.51.100.7'): ResponseInterface
    {
        $now = self::getContainer()->get(Clock::class)->now()->getTimestamp();
        // The client address the windows count by.
        $client->getKernelBrowser()->setServerParameter('REMOTE_ADDR', $from);

        return $client->request('POST', $path, [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'],
            'json'    => $body + ['hp' => ''] + self::forge($now, $now, $purpose),
        ]);
    }

    /** @return list<MailIntent> the queued mails of one occasion in the order they were queued */
    private static function mailsOf(string $occasion): array
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->clear();

        return array_values($em->getRepository(MailIntent::class)->findBy(['occasion' => $occasion], ['createdAt' => 'ASC', 'id' => 'ASC']));
    }

    /** The raw token of the link in a queued confirmation mail. */
    private static function tokenOf(MailIntent $mail): string
    {
        $request = $mail->payload()['request'] ?? null;
        $fields = \is_array($request) ? $request['fields'] ?? null : null;
        $link = \is_array($fields) ? $fields['link'] ?? null : null;
        self::assertIsString($link);
        parse_str((string) parse_url(self::getContainer()->get(FieldSealer::class)->open($link), \PHP_URL_QUERY), $query);
        self::assertIsString($query['token'] ?? null);

        return $query['token'];
    }
}
