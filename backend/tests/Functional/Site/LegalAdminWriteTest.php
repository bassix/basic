<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Application\LegalRevisions;
use App\Core\Site\Domain\LegalRevision;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\SettingsEdit;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * SR-07, admin write side: draft, revise, preview and publish through `legal.write`, `legal.read` and `legal.publish`
 * with version and base protection, XSS and private-placeholder canaries, and no draft in the public API.
 */
final class LegalAdminWriteTest extends ApiTestCase
{
    use StaffAccounts;

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTheFirstSaveOfATemplateCreatesOnlyOneDraftOnBaseZero(): void
    {
        $client = $this->signedIn(Profile::Editorial);
        $items = $client->request('GET', '/api/admin/legal')->toArray()['items'];
        $privacy = array_first(array_filter($items, static fn (array $i): bool => 'privacy' === $i['kind'] && 'en' === $i['locale']));
        self::assertIsString($privacy['template']);
        [$heading, $body] = explode("\n\n", $privacy['template'], 2);
        $title = substr($heading, 2);
        self::assertSame([], self::getContainer()->get(LegalRevisions::class)->history('privacy', 'en'));

        $response = $this->send($client, 'POST', '/api/admin/legal/privacy/en/drafts', ['title' => $title, 'body' => $body, 'baseRevision' => 0]);

        self::assertSame(201, $response->getStatusCode());
        $saved = $response->toArray();
        self::assertSame([$title, $body, 1, 0, false], [$saved['title'], $saved['body'], $saved['revision'], $saved['baseRevision'], $saved['live']]);
        self::assertCount(1, self::getContainer()->get(LegalRevisions::class)->history('privacy', 'en'));
    }

    /** @return iterable<string, array{string, string}> */
    public static function documents(): iterable
    {
        yield 'imprint' => ['imprint', 'legal-notice'];

        yield 'privacy' => ['privacy', 'privacy'];

        yield 'terms' => ['terms', 'terms'];
    }

    #[DataProvider('documents')]
    public function testEditorialDraftsPreviewsAndPublishesEveryKind(string $kind, string $slug): void
    {
        $this->seed(terms: true);
        $editor = $this->signedIn(Profile::Editorial);

        $created = $this->send($editor, 'POST', '/api/admin/legal/' . $kind . '/de/drafts', ['title' => 'Neuer Titel', 'body' => "## Abschnitt\n\nBetreiber: {{operator.public.legalName}}"]);

        self::assertSame(201, $created->getStatusCode(), $created->getContent(false));
        $draft = $created->toArray();
        self::assertSame(['draft', 1, 0, false], [$draft['state'], $draft['version'], $draft['baseRevision'], $draft['live']]);
        self::assertStringContainsString('no-store', $created->getHeaders()['cache-control'][0]);

        $revised = $this->send($editor, 'PUT', '/api/admin/legal/revisions/' . $draft['id'], ['title' => 'Neuer Titel 2', 'body' => 'Zweiter Text', 'expectedVersion' => $draft['version']]);
        self::assertSame(200, $revised->getStatusCode(), $revised->getContent(false));
        self::assertSame([2, 'Zweiter Text'], [$revised->toArray()['version'], $revised->toArray()['body']]);

        $preview = $editor->request('GET', '/api/admin/legal/revisions/' . $draft['id'] . '/preview');
        self::assertSame(200, $preview->getStatusCode());
        self::assertStringContainsString('no-store', $preview->getHeaders()['cache-control'][0]);
        self::assertSame(['Neuer Titel 2', $slug], [$preview->toArray()['title'], $preview->toArray()['slug']]);
        self::assertStringContainsString('Zweiter Text', $preview->toArray()['bodyHtml']);
        self::assertFalse($preview->toArray()['damagedComment']);

        $public = $this->client()->request('GET', '/api/legal/de/' . $slug);
        self::assertStringNotContainsString('Zweiter Text', $public->getContent(false), 'A draft is not public.');

        $published = $this->send($editor, 'POST', '/api/admin/legal/revisions/' . $draft['id'] . '/publish', ['expectedVersion' => 2]);
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));
        self::assertSame([true, 'published'], [$published->toArray()['live'], $published->toArray()['state']]);

        $public = $this->client()->request('GET', '/api/legal/de/' . $slug);
        self::assertSame('Neuer Titel 2', $public->toArray()['title']);
        self::assertContains('no-cache', array_map(trim(...), explode(',', $public->getHeaders()['cache-control'][0])), 'A publish shows at once behind a shared cache.');
    }

    public function testThePreviewSaysThatACommentHasNoEnd(): void
    {
        $this->seed();
        $editor = $this->signedIn(Profile::Editorial);
        $draft = $this->send($editor, 'POST', '/api/admin/legal/privacy/en/drafts', ['title' => 'T', 'body' => "Above.\n\n<!-- section:news\n\nBelow."])->toArray();
        $preview = $editor->request('GET', '/api/admin/legal/revisions/' . $draft['id'] . '/preview')->toArray();

        self::assertTrue($preview['damagedComment']);
        self::assertStringContainsString('Below.', $preview['bodyHtml']);
    }

    /** The check asks what the page shows, and there a damaged comment hides no heading. */
    public function testAHeadingBehindADamagedCommentIsRefusedLikeAnyOther(): void
    {
        $this->seed();
        $editor = $this->signedIn(Profile::Editorial);

        foreach (["<!-- note\n\n# Heading\n\nText" => 422, "<!-- note\n\n# Heading -->\n\nText" => 201] as $body => $status) {
            self::assertSame($status, $this->send($editor, 'POST', '/api/admin/legal/privacy/en/drafts', ['title' => 'T', 'body' => $body])->getStatusCode(), $body);
        }
    }

    public function testAStaleExpectedVersionIsAConflictWithTheCurrentVersionAndChangesNothing(): void
    {
        $this->seed();
        $editor = $this->signedIn(Profile::Editorial);
        $draft = $this->send($editor, 'POST', '/api/admin/legal/privacy/en/drafts', ['title' => 'T', 'body' => 'First'])->toArray();
        $this->send($editor, 'PUT', '/api/admin/legal/revisions/' . $draft['id'], ['title' => 'T', 'body' => 'Other editor', 'expectedVersion' => 1]);

        $stale = $this->send($editor, 'PUT', '/api/admin/legal/revisions/' . $draft['id'], ['title' => 'T', 'body' => 'Overwrite', 'expectedVersion' => 1]);

        self::assertSame(409, $stale->getStatusCode());
        self::assertSame(['version_conflict', 2, 0], [$stale->toArray(false)['code'], $stale->toArray(false)['currentVersion'], $stale->toArray(false)['liveRevision']]);
        self::assertSame('Other editor', $editor->request('GET', '/api/admin/legal/revisions/' . $draft['id'])->toArray()['body']);

        $publishStale = $this->send($editor, 'POST', '/api/admin/legal/revisions/' . $draft['id'] . '/publish', ['expectedVersion' => 1]);
        self::assertSame([409, 2], [$publishStale->getStatusCode(), $publishStale->toArray(false)['currentVersion']]);
    }

    public function testADraftBasedOnAnOlderRevisionIsNotPublished(): void
    {
        $this->seed();
        $editor = $this->signedIn(Profile::Editorial);
        $one = $this->send($editor, 'POST', '/api/admin/legal/imprint/en/drafts', ['title' => 'One', 'body' => 'Text one'])->toArray();
        $two = $this->send($editor, 'POST', '/api/admin/legal/imprint/en/drafts', ['title' => 'Two', 'body' => 'Text two'])->toArray();
        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/legal/revisions/' . $one['id'] . '/publish', ['expectedVersion' => 1])->getStatusCode());

        $refused = $this->send($editor, 'POST', '/api/admin/legal/revisions/' . $two['id'] . '/publish', ['expectedVersion' => 1]);

        self::assertSame([409, 'version_conflict', 1], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['liveRevision']]);
        self::assertSame('One', $this->client()->request('GET', '/api/legal/en/legal-notice')->toArray()['title']);
        $view = $editor->request('GET', '/api/admin/legal/revisions/' . $two['id'])->toArray();
        self::assertSame(['draft', true], [$view['state'], $view['outdated']]);
    }

    public function testADraftOnABaseTheEditorDidNotSeeIsAConflictAndWritesNothing(): void
    {
        $this->seed();
        $editor = $this->signedIn(Profile::Editorial);
        $url = '/api/admin/legal/privacy/fr/drafts';
        // the editor opened the document while nothing was live; another editor publishes meanwhile
        $other = $this->send($editor, 'POST', $url, ['title' => 'Autre', 'body' => 'Texte publié', 'baseRevision' => 0])->toArray();
        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/legal/revisions/' . $other['id'] . '/publish', ['expectedVersion' => 1])->getStatusCode());

        $stale = $this->send($editor, 'POST', $url, ['title' => 'Mien', 'body' => 'Ancien texte', 'baseRevision' => 0]);

        self::assertSame([409, 'version_conflict', null, 1], [$stale->getStatusCode(), $stale->toArray(false)['code'], $stale->toArray(false)['currentVersion'], $stale->toArray(false)['liveRevision']]);
        self::assertStringNotContainsString('Ancien texte', $stale->getContent(false));
        self::assertCount(1, $editor->request('GET', '/api/admin/legal/privacy/fr/revisions')->toArray()['items'], 'Nothing was written.');

        $current = $this->send($editor, 'POST', $url, ['title' => 'Mien', 'body' => 'Sur la version 1', 'baseRevision' => 1]);
        self::assertSame([201, 1], [$current->getStatusCode(), $current->toArray()['baseRevision']]);
        self::assertSame(201, $this->send($editor, 'POST', $url, ['title' => 'Sans', 'body' => 'Sans base'])->getStatusCode(), 'Without the member the draft is based on the live revision.');

        foreach ([-1, '1', 1.5, null] as $invalid) {
            $refused = $this->send($editor, 'POST', $url, ['title' => 'T', 'body' => 'x', 'baseRevision' => $invalid]);
            self::assertSame([422, [['field' => 'baseRevision', 'code' => 'invalid']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']], var_export($invalid, true));
        }
    }

    public function testXssAndPrivatePlaceholdersAreInertInThePreviewAndTheHelp(): void
    {
        $canary = $this->seedCanary();
        $editor = $this->signedIn(Profile::Editorial);
        $body = "<script>alert('xss-canary')</script>\n\n[x](javascript:alert(1)) <img src=x onerror=alert(2)>\n\n{{operator.contactRecipients}} {{operator.fromAddress}} {{operator.public.email}} {{operator.private}}";
        $draft = $this->send($editor, 'POST', '/api/admin/legal/privacy/en/drafts', ['title' => 'Privacy <b>x</b>', 'body' => $body])->toArray();

        $preview = $editor->request('GET', '/api/admin/legal/revisions/' . $draft['id'] . '/preview');
        $help = $editor->request('GET', '/api/admin/legal/placeholders');

        self::assertSame(200, $preview->getStatusCode());
        self::assertSame(200, $help->getStatusCode());
        $html = $preview->toArray()['bodyHtml'];

        foreach (['<script', 'onerror', 'javascript:'] as $forbidden) {
            self::assertStringNotContainsString($forbidden, $html . $preview->toArray()['title'], $forbidden);
        }
        $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
        self::assertCount(1, $document->querySelectorAll('img'));
        self::assertFalse($document->querySelector('img')?->hasAttribute('src'));
        self::assertStringNotContainsString('<b>', $preview->toArray()['title']);

        foreach ($canary->hidden as $hidden) {
            foreach (CanaryOperator::variants($hidden) as $variant) {
                self::assertStringNotContainsString($variant, $preview->getContent() . $help->getContent(), 'A hidden canary leaked: ' . $hidden);
            }
        }
        $keys = array_column($help->toArray()['items'], 'key');
        self::assertContains('operator.public.legalName', $keys);
        self::assertContains('operator.public.email', $keys);
        self::assertSame([], array_filter($keys, static fn (string $key): bool => str_contains($key, 'contactRecipients') || str_contains($key, 'fromAddress') || str_starts_with($key, 'operator.') && !str_starts_with($key, 'operator.public.')));
        $email = array_first(array_filter($help->toArray()['items'], static fn (array $item): bool => 'operator.public.email' === $item['key']));
        self::assertSame([null, true], [$email['value'], $email['masked']]);
        self::assertStringContainsString('no-store', $help->getHeaders()['cache-control'][0]);
    }

    public function testABodyWithItsOwnHeadingOrBadMembersIsRefused(): void
    {
        $this->seed();
        $editor = $this->signedIn(Profile::Editorial);
        $url = '/api/admin/legal/privacy/en/drafts';

        foreach (["# Second heading\n\ntext", "Intro\n\nHeading\n=======\n\ntext", "> # quoted\n\ntext", "- # listed\n\ntext", '1. # numbered', "x\r\n===\r\n", "#\r\n", '{{unknown}}# Joined heading', '{{operator.public.fax}}# Joined'] as $body) {
            $refused = $this->send($editor, 'POST', $url, ['title' => 'T', 'body' => $body]);
            self::assertSame(422, $refused->getStatusCode());
            self::assertSame([['field' => 'body', 'code' => 'heading']], $refused->toArray(false)['violations']);
            self::assertStringNotContainsString('Second heading', $refused->getContent(false));
        }
        self::assertSame([['field' => 'title', 'code' => 'required']], $this->send($editor, 'POST', $url, ['title' => ' ', 'body' => 'x'])->toArray(false)['violations']);
        self::assertSame(201, $this->send($editor, 'POST', $url, ['title' => 'T', 'body' => "## Fine\n\nA line with # inside"])->getStatusCode(), 'A level-two heading and a # inside a line are fine.');
        self::assertSame('invalid_request', $this->send($editor, 'POST', $url, ['title' => 'T', 'body' => 'x', 'live' => true])->toArray(false)['code']);
        self::assertSame(404, $this->send($editor, 'POST', '/api/admin/legal/cookies/en/drafts', ['title' => 'T', 'body' => 'x'])->getStatusCode());
        self::assertSame(404, $this->send($editor, 'PUT', '/api/admin/legal/revisions/nope', ['title' => 'T', 'body' => 'x', 'expectedVersion' => 1])->getStatusCode());
        self::assertSame(422, $this->send($editor, 'POST', '/api/admin/legal/revisions/nope/publish', ['expectedVersion' => '1'])->getStatusCode());
        self::assertSame(413, $this->send($editor, 'POST', $url, ['title' => 'T', 'body' => str_repeat('x', 1800000)])->getStatusCode());
    }

    public function testTheContactServiceAndAnonymousCallersCannotWriteOrPreview(): void
    {
        $this->seed();
        $draft = $this->send($this->signedIn(Profile::Admin, 'admin@example.org'), 'POST', '/api/admin/legal/terms/en/drafts', ['title' => 'T', 'body' => 'SECRETDRAFT'])->toArray();
        $contact = $this->signedIn(Profile::Contact);
        $requests = [
            ['POST', '/api/admin/legal/terms/en/drafts', ['title' => 'T', 'body' => 'x']],
            ['PUT', '/api/admin/legal/revisions/' . $draft['id'], ['title' => 'T', 'body' => 'x', 'expectedVersion' => 1]],
            ['POST', '/api/admin/legal/revisions/' . $draft['id'] . '/publish', ['expectedVersion' => 1]],
            ['GET', '/api/admin/legal/revisions/' . $draft['id'] . '/preview', []],
            ['GET', '/api/admin/legal/placeholders', []],
        ];

        foreach ($requests as [$method, $url, $body]) {
            $refused = 'GET' === $method ? $contact->request('GET', $url) : $this->send($contact, $method, $url, $body);
            self::assertSame([403, self::FORBIDDEN], [$refused->getStatusCode(), $refused->getContent(false)], $method . ' ' . $url);
            $anonymous = 'GET' === $method ? $this->client()->request('GET', $url) : $this->send($this->client(), $method, $url, $body);
            self::assertSame(401, $anonymous->getStatusCode(), $method . ' ' . $url);
            self::assertStringNotContainsString('SECRETDRAFT', $anonymous->getContent(false));
        }
        self::assertSame(1, $this->signedIn(Profile::Admin, 'admin2@example.org')->request('GET', '/api/admin/legal/revisions/' . $draft['id'])->toArray()['version'], 'Nothing was written.');
    }

    public function testThePreviewOfAPublishedRevisionMatchesThePublicPage(): void
    {
        $this->seed();
        $editor = $this->signedIn(Profile::Editorial);
        $draft = $this->send($editor, 'POST', '/api/admin/legal/privacy/en/drafts', ['title' => 'Privacy', 'body' => 'Contact: {{operator.public.email}} by {{operator.public.legalName}}'])->toArray();
        $this->send($editor, 'POST', '/api/admin/legal/revisions/' . $draft['id'] . '/publish', ['expectedVersion' => 1]);

        $public = $this->client()->request('GET', '/api/legal/en/privacy')->toArray();
        $preview = $editor->request('GET', '/api/admin/legal/revisions/' . $draft['id'] . '/preview')->toArray();

        self::assertSame([$public['title'], $public['bodyHtml']], [$preview['title'], $preview['bodyHtml']]);
        self::assertSame(LegalRevision::SLUGS['privacy'], $preview['slug']);
    }

    /** Whatever got into a revision, the page has one h1: a second one is rendered as an h2. */
    public function testASecondHeadingThatGotPastTheCheckIsRenderedAsH2(): void
    {
        $this->seed();
        $revisions = self::getContainer()->get(LegalRevisions::class);
        $draft = $revisions->addDraft('privacy', 'en', 'Title', "Intro\n\n> # Quoted\n\n- # Listed", 'author', new \DateTimeImmutable());
        $revisions->publish($draft->id, $draft->lockVersion, new \DateTimeImmutable());

        $page = $this->client()->request('GET', '/api/legal/en/privacy')->toArray();

        self::assertSame('Title', $page['title']);
        self::assertStringNotContainsString('<h1', $page['bodyHtml']);
        self::assertStringContainsString('<h2>Quoted</h2>', $page['bodyHtml']);
    }

    private function seed(bool $terms = false): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();

        if ($terms) {
            $em = self::getContainer()->get(EntityManagerInterface::class);
            $settings = $em->find(Settings::class, 1);
            self::assertInstanceOf(Settings::class, $settings);
            SettingsEdit::apply($settings, legalTerms: true);
            $em->flush();
        }
    }

    private function seedCanary(): CanaryOperator
    {
        $canary = CanaryOperator::create();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Basic Demo', 'en', Settings::LOCALES, 'Europe/Berlin'));
        $em->flush();
        $em->clear();

        return $canary;
    }

    private function signedIn(Profile $profile, string $email = 'erik@example.org'): Client
    {
        $client = $this->client();
        self::signInAs($client, self::staff($email, profiles: [$profile]));

        return $client;
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }

    /** @param array<mixed> $body */
    private function send(Client $client, string $method, string $url, array $body): ResponseInterface
    {
        return $client->request($method, $url, [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'],
            'body'    => json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }
}
