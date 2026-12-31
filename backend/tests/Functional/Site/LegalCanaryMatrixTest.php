<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\ChannelRecorder;
use App\Tests\Support\RepositoryContentKernel;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * Canary matrix of R-95-60 over the real templates in `content/legal/` (all seven languages, both pages): no hidden
 * canary or variant appears in any status, header, body, log record or the OpenAPI document; the allowed fields are
 * present in every legal notice, the public contacts only as masked spans, and no body contains a raw e-mail address.
 * The warning assertions about forbidden placeholders live in {@see LegalCanaryTest}, which needs fixture templates.
 */
#[Group('critical')]
final class LegalCanaryMatrixTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testHiddenCanariesAppearInNoChannelOfAnyLanguage(): void
    {
        $client = self::createClient();
        $canary = CanaryOperator::create();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Basic Demo', 'en', Settings::LOCALES, 'Europe/Berlin', legalTerms: true));
        $em->flush();
        $recorder = new ChannelRecorder($client, static function (): TestHandler {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);

            return $handler;
        });

        foreach (Settings::LOCALES as $locale) {
            foreach (['legal-notice', 'privacy', 'terms'] as $slug) {
                self::assertSame(200, $recorder->request('GET', '/api/legal/' . $locale . '/' . $slug), $locale . '/' . $slug);
            }
        }

        // The recorder keeps the ETag of the last 200 answer, here it/terms.
        self::assertSame(304, $recorder->request('GET', '/api/legal/it/terms', ['If-None-Match' => (string) $recorder->etag]));
        self::assertSame(200, $recorder->request('GET', '/api/legal/xx/legal-notice'));
        self::assertSame(404, $recorder->request('GET', '/api/legal/de/nothing-here'));
        self::assertSame(405, $recorder->request('POST', '/api/legal/fr/legal-notice'));
        $all = $recorder->everything(self::$kernel?->getProjectDir() ?? '');

        // The client reboots the kernel between requests: log records of later requests must still be collected (24 routed GET answers).
        self::assertGreaterThanOrEqual(24, count(array_filter($recorder->channels, static fn (string $channel): bool => str_starts_with($channel, 'log Info Matched route'))));

        foreach ($canary->hidden as $hidden) {
            foreach (CanaryOperator::variants($hidden) as $variant) {
                self::assertStringNotContainsString($variant, $all, 'A hidden canary leaked: ' . $hidden);
            }
        }

        foreach (Settings::LOCALES as $locale) {
            $html = $this->html($recorder, '/api/legal/' . $locale . '/legal-notice');

            foreach ([$canary->operator->legalName, $canary->operator->city, $canary->operator->street] as $visible) {
                self::assertStringContainsString($visible, $html, 'An allowed field is missing in ' . $locale . ': ' . $visible);
            }

            foreach (['email', 'phone', 'mobile', 'whatsapp'] as $kind) {
                self::assertStringContainsString('<span class="bx-contact" data-kind="' . $kind . '">', $html, $locale);
            }
        }

        foreach ($recorder->bodies as $url => $body) {
            self::assertDoesNotMatchRegularExpression('/[\w.+-]+@[\w-]+\.\w+/', $body, $url);
        }

        $fallback = json_decode($recorder->bodies['/api/legal/xx/legal-notice'], true, flags: JSON_THROW_ON_ERROR);
        self::assertSame('en', $fallback['locale'], 'An unknown locale falls back to English.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new RepositoryContentKernel('test', false, starterTemplates: true);
    }

    private function html(ChannelRecorder $recorder, string $url): string
    {
        $page = json_decode($recorder->bodies[$url], true, flags: JSON_THROW_ON_ERROR);
        self::assertIsArray($page);
        self::assertIsString($page['bodyHtml']);

        return $page['bodyHtml'];
    }
}
