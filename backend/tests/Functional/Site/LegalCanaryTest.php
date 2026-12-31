<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\ChannelRecorder;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;

/**
 * Canary matrix subset of R-95-60 for the legal pages: every operator field carries a unique canary, then every
 * channel (bodies and headers of 200, 304, 404 and 405 answers in several locales, OpenAPI document, all log records
 * including the warnings about forbidden placeholders) is searched for each hidden canary, reversed, Base64-encoded
 * and reversed-Base64-encoded. The allowed fields must be present, the public contacts only as masked spans.
 */
#[Group('critical')]
final class LegalCanaryTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testHiddenCanariesAppearInNoChannelAndAllowedFieldsArePresent(): void
    {
        $client = self::createClient();
        $canary = CanaryOperator::create();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Basic Demo', 'en', ['en', 'de'], 'Europe/Berlin', legalTerms: true));
        $em->flush();
        $recorder = new ChannelRecorder($client, static function (): TestHandler {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);

            return $handler;
        });
        $request = $recorder->request(...);

        self::assertSame(200, $request('GET', '/api/legal/en/legal-notice'));
        self::assertSame(304, $request('GET', '/api/legal/en/legal-notice', ['If-None-Match' => (string) $recorder->etag]));
        self::assertSame(200, $request('GET', '/api/legal/de/legal-notice'));
        self::assertSame(200, $request('GET', '/api/legal/xx/privacy'));
        self::assertSame(200, $request('GET', '/api/legal/de/terms'));
        self::assertSame(404, $request('GET', '/api/legal/en/nothing-here'));
        self::assertSame(404, $request('GET', '/api/legal/en/..%2f..%2f..%2foutside'));
        self::assertSame(405, $request('POST', '/api/legal/en/legal-notice'));
        $all = $recorder->everything(self::$kernel?->getProjectDir() ?? '');
        $bodies = $recorder->bodies;

        // The forbidden placeholders were seen and logged (key names only), so the search below covers the warning lines.
        self::assertStringContainsString('"placeholder":"operator.dpoEmail"', $all);
        self::assertContains('operator.dpoEmail', $recorder->warnings);
        self::assertContains('operator.contactRecipients', $recorder->warnings);
        self::assertGreaterThan(10, count($recorder->channels));

        foreach ($canary->hidden as $hidden) {
            foreach (CanaryOperator::variants($hidden) as $variant) {
                self::assertStringNotContainsString($variant, $all, 'A hidden canary leaked: ' . $hidden);
            }
        }

        $legalNotice = $bodies['/api/legal/en/legal-notice'];

        foreach ([$canary->operator->legalName, $canary->operator->city, $canary->operator->street] as $visible) {
            self::assertStringContainsString($visible, $legalNotice, 'An allowed field is missing: ' . $visible);
        }

        foreach (['email', 'phone', 'mobile', 'whatsapp'] as $kind) {
            self::assertStringContainsString('<span class=\"bx-contact\" data-kind=\"' . $kind . '\">', $legalNotice);
        }

        foreach ($bodies as $body) {
            self::assertDoesNotMatchRegularExpression('/[\w.+-]+@[\w-]+\.\w+/', $body);
        }
    }
}
