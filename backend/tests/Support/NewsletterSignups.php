<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** Helpers of the newsletter functional tests: a seeded client, the sign-up payload around a form token, and the confirmation link out of the queued mail. */
trait NewsletterSignups
{
    use FormTokenHelpers;

    private const string TEXT = 'I agree to receive the newsletter and know that I can unsubscribe at any time.';

    private function signupClient(bool $offered = true): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->getKernelBrowser()->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();

        if ($offered) {
            $now = new \DateTimeImmutable();
            $config = ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null];
            $account = MailAccount::create('Test', 'Test', $config, $config, $now, 'test');
            $account->markSmtpVerified($account->smtpFingerprint());
            self::getContainer()->get(MailAccounts::class)->save($account);
            self::getContainer()->get(NewsletterLists::class)->save(new NewsletterList('019a0000-0000-7000-8000-0000000000ab', 'signup', ['en' => 'Signup'], true, $now));
        }

        return $client;
    }

    private function controlledClock(): MutableClock
    {
        $clock = new MutableClock();
        self::getContainer()->set(Clock::class, $clock);

        return $clock;
    }

    /** @return array{ts0: int, ts: int, nonce: string, sig: string} a token issued one minute ago */
    private function formToken(?int $now = null): array
    {
        $now ??= self::now();

        return self::forge($now - 60, $now - 60, 'newsletter');
    }

    /**
     * @param array<string, mixed> $overrides
     *
     * @return array<string, mixed>
     */
    private function signupPayload(string $email, array $overrides = [], ?int $now = null, ?string $name = null): array
    {
        return $overrides + $this->formToken($now) + (null === $name ? [] : ['name' => $name]) + ['email' => $email, 'consent' => true, 'consentText' => self::TEXT, 'locale' => 'en', 'hp' => ''];
    }

    /** @param array<string, mixed> $payload */
    private function signup(Client $client, array $payload, string $ip = '198.51.100.10'): ResponseInterface
    {
        return $client->request('POST', '/api/newsletter/subscribe', ['headers' => ['Content-Type' => 'application/json', 'REMOTE_ADDR' => $ip], 'json' => $payload]);
    }

    /** @return list<array<string, mixed>> */
    private function subscribers(): array
    {
        return self::db()->fetchAllAssociative('SELECT id, email, name, status, locale, text_version, confirm_hash, mails_sent FROM newsletter_subscriber ORDER BY email');
    }

    private function mails(): int
    {
        return (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter_confirm'");
    }

    /** The raw token of the newest confirmation link, read out of the sealed field of the queued mail. */
    private function confirmationToken(string $address): string
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $intents = $em->getRepository(MailIntent::class)->findBy(['occasion' => 'newsletter_confirm', 'address' => $address], ['createdAt' => 'DESC']);
        self::assertNotSame([], $intents, 'A confirmation mail is queued for the address.');
        $request = $intents[0]->payload()['request'] ?? null;
        self::assertIsArray($request);
        self::assertIsArray($request['fields']);
        self::assertIsString($request['fields']['link']);
        $link = self::getContainer()->get(FieldSealer::class)->open($request['fields']['link']);
        self::assertMatchesRegularExpression('~^https?://[^/]+/[a-z]{2}/newsletter/confirm/[A-Za-z0-9_-]{22}$~', $link);

        return substr($link, -22);
    }

    private static function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
