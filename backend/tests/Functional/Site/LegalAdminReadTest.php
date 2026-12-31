<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Application\LegalContent;
use App\Core\Site\Application\LegalRevisions;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * SR-07, admin read side: `legal.read` lists, shows the history and reads revisions, drafts included. Editorial and
 * Admin hold it, the contact-service profile and anonymous callers get 401 or 403 without any draft text.
 */
final class LegalAdminReadTest extends ApiTestCase
{
    use StaffAccounts;

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    private const string DRAFT_CANARY = 'DRAFTCANARY-7c1e';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{Profile}> */
    public static function readers(): iterable
    {
        yield 'editorial' => [Profile::Editorial];

        yield 'admin' => [Profile::Admin];
    }

    #[DataProvider('readers')]
    public function testAReaderSeesEveryDocumentWithPublishedDraftAndLastChange(Profile $profile): void
    {
        $revisions = $this->revisions();
        $live = $revisions->addDraft('privacy', 'de', 'Datenschutz', 'Live text', 'author', new \DateTimeImmutable('2026-11-05 09:00:00'));
        $revisions->publish($live->id, $live->lockVersion, new \DateTimeImmutable('2026-11-05 09:30:00'));
        $draft = $revisions->addDraft('privacy', 'de', 'Datenschutz neu', self::DRAFT_CANARY, 'author', new \DateTimeImmutable('2026-11-05 10:00:00'));
        $revisions->reviseDraft($draft->id, $draft->lockVersion, 'Datenschutz neu', self::DRAFT_CANARY . ' edited', new \DateTimeImmutable('2026-11-05 11:00:00'));

        $response = $this->get($this->signedIn($profile), '/api/admin/legal');

        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $items = $response->toArray()['items'];
        self::assertCount(3 * \count(Settings::LOCALES), $items);
        self::assertSame(['imprint', Settings::LOCALES[0]], [$items[0]['kind'], $items[0]['locale']], 'Kinds first, then languages.');
        $privacyDe = array_first(array_filter($items, static fn (array $i): bool => 'privacy' === $i['kind'] && 'de' === $i['locale']));
        self::assertSame(['Datenschutz', 1, false], [$privacyDe['published']['title'], $privacyDe['published']['revision'], $privacyDe['published']['outdated']]);
        self::assertSame(['Datenschutz neu', 2, 'draft', 1, '2026-11-05T11:00:00Z'], [$privacyDe['draft']['title'], $privacyDe['draft']['revision'], $privacyDe['draft']['state'], $privacyDe['draft']['baseRevision'], $privacyDe['changedAt']]);
        self::assertArrayNotHasKey('body', array_filter($privacyDe['draft'], static fn (mixed $v): bool => null !== $v), 'The list carries no bodies.');
        self::assertNull($privacyDe['template'], 'An existing revision never gets template content.');
        $untouched = array_first(array_filter($items, static fn (array $i): bool => 'terms' === $i['kind'] && 'en' === $i['locale']));
        self::assertSame([null, null, null], [$untouched['published'], $untouched['draft'], $untouched['changedAt']]);
    }

    #[DataProvider('readers')]
    public function testUnsavedDocumentsExposeTheExactPublicSourceWithoutCreatingRevisions(Profile $profile): void
    {
        $client = $this->signedIn($profile);
        $content = self::getContainer()->get(LegalContent::class);
        $items = $this->get($client, '/api/admin/legal')->toArray()['items'];

        foreach ($items as $item) {
            $slug = 'imprint' === $item['kind'] ? 'legal-notice' : $item['kind'];
            self::assertSame($content->find($item['locale'], $slug)['markdown'] ?? null, $item['template']);
            self::assertSame([null, null, null], [$item['published'], $item['draft'], $item['changedAt']]);
            self::assertSame([], $this->revisions()->history($item['kind'], $item['locale']), 'Loading is read-only.');
        }

        $privacy = array_first(array_filter($items, static fn (array $i): bool => 'privacy' === $i['kind'] && 'en' === $i['locale']));
        self::assertSame(file_get_contents(__DIR__ . '/../../Fixtures/content/project/legal/en/privacy.md'), $privacy['template'], 'The project override wins.');
        self::assertStringContainsString('{{operator.public.legalName}}', (string) $privacy['template'], 'Placeholders stay unresolved.');
        $imprint = array_first(array_filter($items, static fn (array $i): bool => 'imprint' === $i['kind'] && 'en' === $i['locale']));
        self::assertSame(file_get_contents(__DIR__ . '/../../Fixtures/content/legal/en/legal-notice.md'), $imprint['template'], 'Imprint uses the public legal-notice slug.');
        $missing = array_first(array_filter($items, static fn (array $i): bool => 'privacy' === $i['kind'] && 'de' === $i['locale']));
        self::assertNull($missing['template'], 'No fallback to the existing English template.');
    }

    public function testAPublishedRevisionWithoutADraftDoesNotExposeATemplate(): void
    {
        $live = $this->revisions()->addDraft('privacy', 'en', 'Saved title', 'Saved body', 'author', new \DateTimeImmutable());
        $this->revisions()->publish($live->id, $live->lockVersion, new \DateTimeImmutable());
        $client = $this->signedIn(Profile::Editorial);
        $items = $this->get($client, '/api/admin/legal')->toArray()['items'];
        $privacy = array_first(array_filter($items, static fn (array $i): bool => 'privacy' === $i['kind'] && 'en' === $i['locale']));

        self::assertNull($privacy['template']);
        self::assertNull($privacy['draft']);
        self::assertSame($live->id, $privacy['published']['id']);
        self::assertSame('Saved body', $this->get($client, '/api/admin/legal/revisions/' . $live->id)->toArray()['body']);
    }

    #[DataProvider('readers')]
    public function testTheHistoryAndOneRevisionShowTheDraftAndMarkAnOutdatedBase(Profile $profile): void
    {
        $revisions = $this->revisions();
        $first = $revisions->addDraft('terms', 'fr', 'CGU', 'One', 'author', new \DateTimeImmutable('2026-11-05 09:00:00'));
        $stale = $revisions->addDraft('terms', 'fr', 'CGU stale', self::DRAFT_CANARY, 'author', new \DateTimeImmutable('2026-11-05 09:10:00'));
        $revisions->publish($first->id, $first->lockVersion, new \DateTimeImmutable('2026-11-05 09:30:00'));
        $client = $this->signedIn($profile);

        $history = $this->get($client, '/api/admin/legal/terms/fr/revisions');

        self::assertSame(200, $history->getStatusCode());
        $items = $history->toArray()['items'];
        self::assertSame([[2, 'draft', false, true], [1, 'published', true, false]], array_map(static fn (array $i): array => [$i['revision'], $i['state'], $i['live'], $i['outdated']], $items));
        self::assertStringNotContainsString(self::DRAFT_CANARY, $history->getContent(), 'The history carries no bodies.');

        $one = $this->get($client, '/api/admin/legal/revisions/' . $stale->id);

        self::assertSame(200, $one->getStatusCode());
        self::assertSame([self::DRAFT_CANARY, $stale->lockVersion, true, 0], [$one->toArray()['body'], $one->toArray()['version'], $one->toArray()['outdated'], $one->toArray()['baseRevision']]);
        self::assertStringContainsString('no-store', $one->getHeaders()['cache-control'][0]);
    }

    public function testUnknownDocumentsAndRevisionsAreNotFound(): void
    {
        $client = $this->signedIn(Profile::Editorial);

        foreach (['/api/admin/legal/cookies/de/revisions', '/api/admin/legal/terms/xx/revisions', '/api/admin/legal/revisions/nope'] as $url) {
            self::assertSame(404, $this->get($client, $url)->getStatusCode(), $url);
        }
    }

    public function testTheContactServiceAndAnonymousCallersSeeNoDraft(): void
    {
        $draft = $this->revisions()->addDraft('imprint', 'en', 'Imprint', self::DRAFT_CANARY, 'author', new \DateTimeImmutable());
        $urls = ['/api/admin/legal', '/api/admin/legal/imprint/en/revisions', '/api/admin/legal/revisions/' . $draft->id];
        $contact = $this->signedIn(Profile::Contact);

        foreach ($urls as $url) {
            $refused = $this->get($contact, $url);
            self::assertSame([403, self::FORBIDDEN], [$refused->getStatusCode(), $refused->getContent(false)], $url);
            $anonymous = $this->get($this->client(), $url);
            self::assertSame(401, $anonymous->getStatusCode(), $url);
            self::assertStringNotContainsString(self::DRAFT_CANARY, $anonymous->getContent(false));
        }
    }

    public function testADraftNeverReachesThePublicPage(): void
    {
        $revisions = $this->revisions();
        $revisions->addDraft('privacy', 'en', 'Privacy', self::DRAFT_CANARY, 'author', new \DateTimeImmutable());

        $public = $this->get($this->client(), '/api/legal/en/privacy');

        self::assertStringNotContainsString(self::DRAFT_CANARY, $public->getContent(false));
    }

    private function revisions(): LegalRevisions
    {
        return self::getContainer()->get(LegalRevisions::class);
    }

    private function get(Client $client, string $url): ResponseInterface
    {
        return $client->request('GET', $url);
    }

    private function signedIn(Profile $profile): Client
    {
        $client = $this->client();
        self::signInAs($client, self::staff($profile->name . '@example.org', profiles: [$profile]));

        return $client;
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }
}
