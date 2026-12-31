<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\SettingsEdit;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** `legal.terms` (R-23-03): the terms page exists only while the setting is on; off answers the same neutral 404 as an unknown slug. */
final class LegalTermsSwitchTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testOffAnswersTheSameProblemAsAnUnknownSlug(): void
    {
        $client = self::createClient();
        $this->seed();
        $off = $this->get($client, '/api/legal/en/terms');
        $unknown = $this->get($client, '/api/legal/en/does-not-exist');

        self::assertSame(404, $off->getStatusCode());
        self::assertSame($unknown->getStatusCode(), $off->getStatusCode());
        self::assertSame($unknown->getContent(false), $off->getContent(false));
        self::assertSame($unknown->getHeaders(false)['cache-control'], $off->getHeaders(false)['cache-control']);
        self::assertSame($unknown->getHeaders(false)['content-type'], $off->getHeaders(false)['content-type']);
        // No locale makes the page appear: the fallback must not bypass the switch.
        self::assertSame(404, $this->get($client, '/api/legal/de/terms')->getStatusCode());
        self::assertSame(404, $this->get($client, '/api/legal/xx/terms')->getStatusCode());
    }

    public function testOnServesThePageAndTheOtherSlugsAreUnchanged(): void
    {
        $client = self::createClient();
        $this->seed();
        $this->switch(true);
        $page = $this->get($client, '/api/legal/en/terms');

        self::assertSame(200, $page->getStatusCode());
        self::assertSame(['terms', 'en', 'Terms (fixture)'], [$page->toArray()['slug'], $page->toArray()['locale'], $page->toArray()['title']]);
        self::assertStringContainsString('Terms of Demo Studio GmbH.', $page->toArray()['bodyHtml']);
        self::assertSame(200, $this->get($client, '/api/legal/en/legal-notice')->getStatusCode());
        self::assertSame(200, $this->get($client, '/api/legal/en/privacy')->getStatusCode());
        self::assertSame(404, $this->get($client, '/api/legal/en/terms-and-conditions')->getStatusCode());
    }

    public function testSwitchingItOffTakesEffectAtOnceAndTheOnAnswerIsRevalidatedNotKept(): void
    {
        $client = self::createClient();
        $this->seed();
        $this->switch(true);
        $on = $this->get($client, '/api/legal/en/terms');
        $directives = array_map(trim(...), explode(',', $on->getHeaders()['cache-control'][0]));
        $etag = $on->getHeaders()['etag'][0];

        self::assertSame(['no-cache'], array_values(array_intersect($directives, ['no-cache', 'public', 'max-age=60'])), 'A public max-age would keep the 200 after the switch is turned off.');
        self::assertSame(304, $this->get($client, '/api/legal/en/terms', ['If-None-Match' => $etag])->getStatusCode());

        $this->switch(false);
        $revalidated = $this->get($client, '/api/legal/en/terms', ['If-None-Match' => $etag]);

        self::assertSame(404, $revalidated->getStatusCode(), 'The stored ETag must not produce a 304 once the page is switched off.');
        self::assertSame('no-store, private', $revalidated->getHeaders(false)['cache-control'][0]);

        $this->switch(true);
        self::assertSame(200, $this->get($client, '/api/legal/en/terms')->getStatusCode());
    }

    public function testEveryLegalPageIsRevalidatedLikeTheTermsPage(): void
    {
        $client = self::createClient();
        $this->seed();
        $directives = array_map(trim(...), explode(',', $this->get($client, '/api/legal/en/privacy')->getHeaders()['cache-control'][0]));
        sort($directives);

        // a publish (SR-07) must show at once: no 60 seconds in a shared cache for any legal page
        self::assertSame(['no-cache', 'private'], $directives);
    }

    private function seed(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
    }

    private function switch(bool $on): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, legalTerms: $on);
        $em->flush();
    }

    /** @param array<string, string> $headers */
    private function get(\Symfony\Contracts\HttpClient\HttpClientInterface $client, string $url, array $headers = []): ResponseInterface
    {
        return $client->request('GET', $url, ['headers' => $headers + ['Accept' => 'application/json']]);
    }
}
