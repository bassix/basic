<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Shared\Application\Seeder;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\OperatorEdit;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class LegalPageTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testLegalNoticeIsSanitizedHtmlWithTheOperatorAndMaskedContacts(): void
    {
        $response = $this->get('/api/legal/en/legal-notice');
        $page = $response->toArray();

        self::assertResponseStatusCodeSame(200);
        self::assertResponseHeaderSame('content-type', 'application/json');
        self::assertSame(['slug', 'locale', 'title', 'bodyHtml', 'updatedAt'], array_keys($page));
        self::assertSame(['legal-notice', 'en', 'Legal notice of Demo Studio GmbH'], [$page['slug'], $page['locale'], $page['title']]);
        self::assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/', $page['updatedAt']);
        self::assertStringNotContainsString('<h1>', $page['bodyHtml']);
        self::assertStringContainsString('Provider: Demo Studio GmbH, Meßweg 7, 41542 Dormagen.', $page['bodyHtml']);
        self::assertStringContainsString('Website: Basic Demo (en), copyright 2031.', $page['bodyHtml']);
        self::assertStringContainsString('<table>', $page['bodyHtml']);
        // The complete demo supplies all four masked public contact kinds.
        // Empty placeholders with the kind only: the browser decodes the value after hydration (R-95-06).
        self::assertStringContainsString('<td><span class="bx-contact" data-kind="email"></span></td>', $page['bodyHtml']);
        self::assertStringContainsString('<td><span class="bx-contact" data-kind="phone"></span></td>', $page['bodyHtml']);
        self::assertStringContainsString('<td><span class="bx-contact" data-kind="whatsapp"></span></td>', $page['bodyHtml']);
        self::assertStringContainsString('<td><span class="bx-contact" data-kind="mobile"></span></td>', $page['bodyHtml']);
        self::assertSame(4, substr_count($page['bodyHtml'], 'bx-contact'));
        self::assertSame(4, substr_count($page['bodyHtml'], 'data-'));
        // Non-public keys render empty.
        self::assertStringContainsString('Not public, must render empty: [] [] [] [] []', $page['bodyHtml']);
        self::assertStringContainsString('<a href="https://example.org/path" rel="noopener noreferrer">safe link</a>', $page['bodyHtml']);
        // No contact value in any form.
        self::assertDoesNotMatchRegularExpression('/@|[0-9]{6,}|canary/', $response->getContent());
    }

    public function testDisabledLanguageIsNotServedButTheDefaultConfigStillAnswers(): void
    {
        $this->get('/api/legal/pl/legal-notice');
        self::assertResponseStatusCodeSame(200);

        $_SERVER['APP_LOCALES'] = '["en","de","fr","it","nl"]';

        try {
            $this->get('/api/legal/pl/legal-notice');
            self::assertResponseStatusCodeSame(404);
            $this->get('/api/legal/de/legal-notice');
            self::assertResponseStatusCodeSame(200);
        } finally {
            unset($_SERVER['APP_LOCALES']);
        }
    }

    public function testHostileTemplateAttributesDoNotSurvive(): void
    {
        $body = $this->get('/api/legal/en/legal-notice')->toArray()['bodyHtml'];

        foreach (['<script', 'alert(', 'onclick', 'javascript:', 'data-parts', 'bx-contact" data-kind="email" data-parts'] as $forbidden) {
            self::assertStringNotContainsString($forbidden, $body, $forbidden);
        }
        $document = \Dom\HTMLDocument::createFromString($body, \LIBXML_NOERROR);
        self::assertCount(4, $document->querySelectorAll('span.bx-contact'));
        self::assertSame('https://example.org/pixel.png', $document->querySelector('img')?->getAttribute('src'));
        self::assertSame('forged span', $document->querySelector('span:not(.bx-contact)')?->textContent);
    }

    public function testCacheHeadersAndConditionalRequest(): void
    {
        $response = $this->get('/api/legal/en/legal-notice');
        $directives = array_map(trim(...), explode(',', $response->getHeaders()['cache-control'][0]));
        sort($directives);
        $etag = $response->getHeaders()['etag'][0];

        // revalidated on every use, so a publish shows at once even behind a shared cache (SR-07); an unchanged page costs a 304
        self::assertContains('no-cache', $directives);
        self::assertNotContains('max-age=60', $directives);
        self::assertMatchesRegularExpression('/^"[0-9a-f]+"$/', $etag);
        self::assertSame(304, $this->get('/api/legal/en/legal-notice', ['If-None-Match' => $etag])->getStatusCode());
        self::assertSame(200, $this->get('/api/legal/en/legal-notice', ['If-None-Match' => '"other"'])->getStatusCode());
    }

    public function testETagChangesWhenTheOperatorDataChange(): void
    {
        $etag = $this->get('/api/legal/en/legal-notice')->getHeaders()['etag'][0];
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $operator = $em->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $operator);
        OperatorEdit::apply($operator, legalName: 'Renamed Studio GmbH');
        $em->flush();

        $response = $this->get('/api/legal/en/legal-notice', ['If-None-Match' => $etag]);

        self::assertSame(200, $response->getStatusCode());
        self::assertNotSame($etag, $response->getHeaders()['etag'][0]);
        self::assertSame('Legal notice of Renamed Studio GmbH', $response->toArray()['title']);
    }

    public function testProjectTemplateWinsOverTheStarterTemplate(): void
    {
        $page = $this->get('/api/legal/en/privacy')->toArray();

        self::assertSame('Privacy (project override)', $page['title']);
        self::assertStringContainsString('Project text of Demo Studio GmbH.', $page['bodyHtml']);
    }

    public function testLocalizedPageHasTheSameEmptyContactPlaceholders(): void
    {
        $page = $this->get('/api/legal/de/legal-notice')->toArray();

        self::assertSame(['de', 'Impressum von Demo Studio GmbH'], [$page['locale'], $page['title']]);
        self::assertStringContainsString('<span class="bx-contact" data-kind="email"></span>', $page['bodyHtml']);
        self::assertDoesNotMatchRegularExpression('/anzeigen|Show /', $page['bodyHtml']);
    }

    /** @return iterable<string, array{string, string}> */
    public static function fallbacks(): iterable
    {
        yield 'page missing in the locale' => ['/api/legal/de/only-en', 'en'];

        yield 'locale without any template' => ['/api/legal/pl/legal-notice', 'en'];

        yield 'unknown locale' => ['/api/legal/xx/legal-notice', 'en'];

        yield 'locale in upper case' => ['/api/legal/DE/legal-notice', 'en'];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('fallbacks')]
    public function testLanguageFallsBackToEnglish(string $url, string $served): void
    {
        $response = $this->get($url);

        self::assertResponseStatusCodeSame(200);
        self::assertSame($served, $response->toArray()['locale']);
    }

    /** @return iterable<string, array{string}> */
    public static function missing(): iterable
    {
        yield 'unknown slug' => ['/api/legal/en/does-not-exist'];

        yield 'unknown slug and locale' => ['/api/legal/xx/does-not-exist'];

        yield 'dots as locale' => ['/api/legal/%2e%2e/legal-notice'];

        yield 'parent directory' => ['/api/legal/en/..'];

        yield 'parent directory to an existing file' => ['/api/legal/en/..%2f..%2f..%2foutside'];

        yield 'double encoded' => ['/api/legal/en/..%252f..%252f..%252foutside'];

        yield 'encoded dots' => ['/api/legal/en/%2e%2e%2f%2e%2e%2f%2e%2e%2foutside'];

        yield 'backslashes' => ['/api/legal/en/..%5c..%5c..%5coutside'];

        yield 'NUL byte' => ['/api/legal/en/legal-notice%00'];

        yield 'NUL byte in the traversal' => ['/api/legal/en/..%2f..%2f..%2foutside%00'];

        yield 'extension' => ['/api/legal/en/legal-notice.md'];

        yield 'upper case' => ['/api/legal/en/Legal-Notice'];

        yield 'too long' => ['/api/legal/en/a-b-c-d-e-f-g-h-i-j-k-l-m-n-o-p-q-r-s-t-u-v-w-x-y-z-0-1-2-3-4-5-6-7'];

        yield 'empty slug' => ['/api/legal/en/'];

        yield 'extra segment' => ['/api/legal/en/legal-notice/extra'];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('missing')]
    public function testUnknownOrMaliciousSlugsAnswerAGeneric404(string $url): void
    {
        $response = $this->get($url);

        self::assertResponseStatusCodeSame(404);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertStringNotContainsString('outside', $response->getContent(false));
        self::assertStringNotContainsString('Fixtures', $response->getContent(false));
    }

    public function testUnknownSlugAnswersTheGenericProblemWithoutCaching(): void
    {
        $response = $this->get('/api/legal/en/does-not-exist');

        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        self::assertSame(['type' => 'about:blank', 'title' => 'Not Found', 'status' => 404, 'detail' => 'The requested resource was not found.'], $response->toArray(false));
    }

    /** @return iterable<string, array{class-string<OperatorSeeder|SettingsSeeder>}> */
    public static function incompleteSetups(): iterable
    {
        yield 'operator only' => [OperatorSeeder::class];

        yield 'settings only' => [SettingsSeeder::class];
    }

    /** @param class-string<OperatorSeeder|SettingsSeeder> $seeder */
    #[\PHPUnit\Framework\Attributes\DataProvider('incompleteSetups')]
    public function testMissingOperatorOrSettingsAnswer404InsteadOfAnEmptyLegalText(string $seeder): void
    {
        $client = self::createClient();
        $service = self::getContainer()->get($seeder);
        self::assertInstanceOf(Seeder::class, $service);
        $service->seed();
        $response = $client->request('GET', '/api/legal/en/legal-notice', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(404);
        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        self::assertStringNotContainsString('Demo', $response->getContent(false));
    }

    public function testWritesAreNotAllowedAndQueryParametersAreIgnored(): void
    {
        $plain = $this->get('/api/legal/en/legal-notice')->getContent();
        self::assertSame($plain, $this->get('/api/legal/en/legal-notice?locale=de&file=../../outside&fields=email')->getContent());

        self::createClient()->request('POST', '/api/legal/en/legal-notice', ['json' => ['bodyHtml' => 'x']]);
        self::assertResponseStatusCodeSame(405);
    }

    /** @param array<string, string> $headers */
    private function get(string $url, array $headers = []): ResponseInterface
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();

        return $client->request('GET', $url, ['headers' => $headers + ['Accept' => 'application/json']]);
    }
}
