<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Shared\Application\AntiSpam\ClientKey;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** Retained blocks use the existing stable newsletter key; ordinary abuse limits keep their rotating form key. */
#[Group('critical')]
final class SuppressionKeyLifetimeTest extends KernelTestCase
{
    public function testAppSecretRotationPreservesExplicitStableSuppressionKeysAndFallbackRotationIsExplicit(): void
    {
        $before = [];

        foreach (['APP_SECRET', 'NEWSLETTER_SECRET'] as $key) {
            $before[$key] = [$_ENV[$key] ?? null, $_SERVER[$key] ?? null];
        }

        try {
            $first = $this->keys('synthetic-form-key-first-1281', 'synthetic-stable-newsletter-key-1281');
            $rotated = $this->keys('synthetic-form-key-second-1281', 'synthetic-stable-newsletter-key-1281');
            self::assertSame($first['suppression'], $rotated['suppression'], 'Routine form-key rotation must not silently lift retained blocks.');
            self::assertNotSame($first['limiter'], $rotated['limiter'], 'The existing form/address limiter binding still rotates.');
            self::assertNotSame($first['suppression'], $first['limiter'], 'The retained key has its own mail-suppression context.');
            self::assertNotSame($first['suppression'], $this->keys('synthetic-form-key-second-1281', 'synthetic-stable-newsletter-key-second-1281')['suppression'], 'Deliberate durable-key rotation invalidates old hashes.');
            self::assertNotSame($this->keys('synthetic-form-key-first-1281', '')['suppression'], $this->keys('synthetic-form-key-second-1281', '')['suppression'], 'An unset newsletter key follows APP_SECRET, with the documented durable-key consequences.');
        } finally {
            self::ensureKernelShutdown();

            foreach ($before as $key => [$environment, $server]) {
                unset($_ENV[$key], $_SERVER[$key]);

                if (null !== $environment) {
                    $_ENV[$key] = $environment;
                }

                if (null !== $server) {
                    $_SERVER[$key] = $server;
                }
            }
        }
    }

    /** @return array{suppression:string,limiter:string} */
    private function keys(string $formSecret, string $newsletterSecret): array
    {
        self::ensureKernelShutdown();
        $_ENV['APP_SECRET'] = $_SERVER['APP_SECRET'] = $formSecret;
        $_ENV['NEWSLETTER_SECRET'] = $_SERVER['NEWSLETTER_SECRET'] = $newsletterSecret;
        self::bootKernel();
        $keys = self::getContainer()->get('app.mail.suppression_keys');
        self::assertInstanceOf(ClientKey::class, $keys);

        return ['suppression' => $keys->emailKey('mail-suppression|person@example.org'), 'limiter' => self::getContainer()->get(ClientKey::class)->emailKey('person@example.org')];
    }
}
