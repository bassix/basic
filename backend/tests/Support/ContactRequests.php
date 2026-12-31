<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\DBAL\Connection;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** Helpers of the contact functional tests: a seeded client, the payload of R-31-02 around a token, posting, and the rows as the database holds them. */
trait ContactRequests
{
    use FormTokenHelpers;

    private const string CLIENT_EMAIL = 'canary-visitor-7f3a@example.invalid';

    private const string CLIENT_NAME = 'Canary Visitor 2b4d';

    private const string CLIENT_MESSAGE = 'canary-message-9c1d I would like to know more about your offer.';

    private function client(): Client
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();

        return $client;
    }

    /** @return array{ts0: int, ts: int, nonce: string, sig: string} a token issued one minute ago */
    private function token(): array
    {
        return self::forge(self::now() - 60, self::now() - 60);
    }

    /**
     * @param array<string, mixed> $token
     * @param array<string, mixed> $overrides
     *
     * @return array<string, mixed>
     */
    private function payload(array $token, array $overrides = []): array
    {
        return $overrides + $token + ['name' => self::CLIENT_NAME, 'email' => self::CLIENT_EMAIL, 'subject' => 'Question', 'message' => self::CLIENT_MESSAGE, 'consent' => true, 'locale' => 'en', 'hp' => ''];
    }

    /**
     * @param array<string, mixed>  $payload
     * @param array<string, string> $headers
     */
    private function post(Client $client, array $payload, array $headers = []): ResponseInterface
    {
        return $client->request('POST', '/api/contact', ['json' => $payload, 'headers' => $headers + ['Accept' => 'application/json']]);
    }

    /** @return list<array<string, mixed>> */
    private function rows(): array
    {
        return $this->connection()->fetchAllAssociative('SELECT id, name, email, subject, message, locale, status, ip_hash, content_hash, extra FROM contact_request ORDER BY created_at, id');
    }

    private function rowsIn(string $table): int
    {
        return (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
    }

    private function connection(): Connection
    {
        $connection = self::getContainer()->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);

        return $connection;
    }
}
