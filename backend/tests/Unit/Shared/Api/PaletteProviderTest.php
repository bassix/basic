<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Api;

use ApiPlatform\Metadata\Get;
use App\Core\Blog\Infrastructure\Persistence\BlogPalette;
use App\Core\Contact\Infrastructure\Persistence\ContactPalette;
use App\Core\Content\Infrastructure\Persistence\ContentPalette;
use App\Core\Content\Infrastructure\Persistence\PublishedTypes;
use App\Core\Customers\Infrastructure\Persistence\Person\PersonPalette;
use App\Core\Identity\Infrastructure\Persistence\IdentityPalette;
use App\Core\Media\Infrastructure\Persistence\MediaPalette;
use App\Core\Newsletter\Infrastructure\Persistence\NewsletterPalette;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Presentation\Api\PaletteProvider;
use App\Tests\Support\StarterModules;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorage;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\User\InMemoryUser;

#[Group('critical')]
final class PaletteProviderTest extends TestCase
{
    public function testEveryScopeChecksItsOwnGrantAndModuleBeforeReading(): void
    {
        $source = $this->createMock(PaletteSource::class);
        $source->expects(self::never())->method('candidates');
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $registered = [new BlogPalette($db), new PersonPalette($db, $this->installation()), new IdentityPalette($db), new ContactPalette($db), new NewsletterPalette($db), new MediaPalette($db), new ContentPalette($db, new PublishedTypes([]), self::createStub(AuthorizationCheckerInterface::class))];
        $source->method('scopes')->willReturnCallback(static function (string $model) use ($registered): array {
            $scopes = [];

            foreach ($registered as $provider) {
                $scopes += $provider->scopes($model);
            }

            return $scopes;
        });
        $sources = ['registered' => $source];

        foreach (['pages' => 'blog.read', 'posts' => 'blog.read', 'users' => 'users.read', 'media' => 'media.read', 'contact' => 'contact.read', 'newsletter' => 'newsletter.subscribers.read', 'customers' => 'customers.read'] as $scope => $grant) {
            foreach ([$this->provider($sources, 'admin.access'), $this->provider($sources, $grant, false)] as $provider) {
                try {
                    $this->search($provider, $scope, 'canary');
                    self::fail($scope);
                } catch (AccessDeniedHttpException) {
                    // The mock also verifies that no records were read.
                }
            }
        }
        $this->expectException(AccessDeniedHttpException::class);
        $this->search($this->provider($sources, 'blog.read', true, 'v4'), 'pages', 'canary');
    }

    public function testARegisteredProjectScopeNeedsNoSharedCatalogue(): void
    {
        $source = self::createStub(PaletteSource::class);
        $source->method('scopes')->willReturn(['hours' => ['module' => 'project_hours', 'permission' => 'project_hours.read']]);
        $hit = ['title' => 'Sunday', 'meta' => '', 'kind' => 'hours', 'route' => '/hours'];
        $source->method('candidates')->willReturn([$hit]);
        $provider = $this->provider(['custom' => $source], 'project_hours.read');
        self::assertSame([$hit], $this->search($provider, 'hours', 'sun'));
        $this->expectException(NotFoundHttpException::class);
        $this->search($provider, 'unknown', 'sun');
    }

    public function testDuplicateScopesFailBeforeAnySearch(): void
    {
        $sources = ['first' => self::createStub(PaletteSource::class), 'second' => self::createStub(PaletteSource::class)];

        foreach ($sources as $source) {
            $source->method('scopes')->willReturn(['hours' => ['module' => 'project_hours', 'permission' => 'project_hours.read']]);
        }
        $this->expectException(\LogicException::class);
        $this->expectExceptionMessageIs('Duplicate palette scope: hours');
        $this->provider($sources, 'project_hours.read');
    }

    public function testPageAndPostTitlesAreSeparateAndTranslationsShareOneSlot(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE blog_post (id INTEGER, kind TEXT, status TEXT, trashed INTEGER)');
        $db->executeStatement('CREATE TABLE blog_post_translation (post_id INTEGER, title TEXT, locale TEXT, search_text TEXT)');
        $db->executeStatement("INSERT INTO blog_post VALUES (1, 'page', 'draft', 0), (2, 'post', 'published', 0)");
        $db->executeStatement("INSERT INTO blog_post_translation VALUES (1, 'Café', 'fr', 'café'), (1, 'Cafe', 'en', 'cafe'), (2, 'Cafeteria', 'en', 'cafeteria')");
        $provider = $this->provider([
            'blog'    => new BlogPalette($db),
            'content' => new ContentPalette($db, new PublishedTypes([]), self::createStub(AuthorizationCheckerInterface::class)),
        ], 'blog.read');
        self::assertSame([['title' => 'Cafe', 'meta' => 'draft:2', 'kind' => 'page', 'route' => '/content/1']], $this->search($provider, 'pages', 'cafe'));
        self::assertSame([['title' => 'Cafeteria', 'meta' => 'published:1', 'kind' => 'post', 'route' => '/content/2']], $this->search($provider, 'posts', 'fé'));
    }

    public function testV4SearchSeparatesPostsFromPagesAndListings(): void
    {
        $db = $this->v4Database();
        $types = new PublishedTypes(['blog' => ['available' => true, 'default' => true]]);
        $access = self::createStub(AuthorizationCheckerInterface::class);
        $access->method('isGranted')->willReturnCallback(static fn (string $permission): bool => 'blog.read' === $permission);
        $sources = ['blog' => new BlogPalette($db), 'content' => new ContentPalette($db, $types, $access)];
        $db->executeStatement("INSERT INTO page VALUES (55, 'post', 0), (56, 'post', 1)");
        $db->executeStatement("INSERT INTO page_translation VALUES (55, 'Test café', 'fr', 'private'), (56, 'Test trash', 'en', 'trash')");
        $db->executeStatement("INSERT INTO page_language_state VALUES (2, 'en', 'published')");
        $posts = $this->provider($sources, 'blog.read', true, 'v4');
        self::assertSame([
            ['title' => 'Test post', 'meta' => 'published:1', 'kind' => 'post', 'route' => '/content/pages/2'],
            ['title' => 'Test café', 'meta' => 'draft:1', 'kind' => 'post', 'route' => '/content/pages/55'],
        ], $this->search($posts, 'posts', 'test'));
        self::assertSame(['Test café'], array_column($this->search($posts, 'posts', 'CAFE'), 'title'));
        $posts = $this->provider($sources, 'blog.read', true, 'v4');
        self::assertSame([], $this->search($posts, 'posts', 'private'));
        self::assertSame([], $this->search($posts, 'posts', 'draft'));
        $pages = $this->provider($sources, 'page.read', true, 'v4');
        self::assertSame(['/content/pages/1', '/content/pages/3'], array_column($this->search($pages, 'pages', 'test'), 'route'));
        $db->executeStatement("INSERT INTO module_state VALUES ('blog', 0)");
        self::assertSame(['Test'], array_column($this->search($pages, 'pages', 'test'), 'title'));
    }

    public function testV4PageReaderCannotFindPostTitlesWithoutBlogRead(): void
    {
        $db = $this->v4Database();
        $types = new PublishedTypes(['blog' => ['available' => true, 'default' => true]]);
        $provider = $this->provider(['content' => new ContentPalette($db, $types, self::createStub(AuthorizationCheckerInterface::class))], 'page.read', true, 'v4');
        self::assertSame(['Test'], array_column($this->search($provider, 'pages', 'test'), 'title'));

        for ($id = 4; $id < 54; ++$id) {
            $db->insert('page', ['id' => $id, 'type' => 'page', 'trashed' => 0]);
            $db->insert('page_translation', ['page_id' => $id, 'title' => 'Other', 'locale' => 'en', 'search_text' => 'other café excerpt']);
        }
        $db->executeStatement("INSERT INTO page VALUES (54, 'page', 0)");
        $db->executeStatement("INSERT INTO page_translation VALUES (54, 'Café', 'en', 'café')");
        self::assertSame(['Café'], array_column($this->search($provider, 'pages', 'cafe'), 'title'));
    }

    public function testV4PostsRequireBlogReadAndAnActiveBlogBeforeReading(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $sources = ['content' => new ContentPalette($db, new PublishedTypes([]), self::createStub(AuthorizationCheckerInterface::class))];

        foreach ([$this->provider($sources, 'page.read', true, 'v4'), $this->provider($sources, 'blog.read', false, 'v4')] as $provider) {
            try {
                $this->search($provider, 'posts', 'canary');
                self::fail('Post search allowed');
            } catch (AccessDeniedHttpException) {
                self::addToAssertionCount(1);
            }
        }
    }

    public function testDirectoryScopesAreSeparateAndOnlyFiveNamesLeaveTheProvider(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE app_user (id INTEGER, display_name TEXT, email TEXT, profiles TEXT, status TEXT)');

        for ($i = 0; $i <= 6; ++$i) {
            $db->insert('app_user', ['id' => $i, 'display_name' => 'Renée', 'email' => $i . '@example.org', 'profiles' => 0 === $i ? '["ROLE_CUSTOMER"]' : '["ROLE_ADMIN"]', 'status' => 'active']);
        }
        $db->executeStatement('CREATE TABLE customer_number (issued TEXT, origin TEXT, owner_id TEXT)');
        $db->executeStatement("INSERT INTO customer_number VALUES ('10001', 'legacy', '0'), ('10002', 'legacy', '1'), ('P-3', 'record', 'a')");
        $db->executeStatement('CREATE TABLE customer (id TEXT, company_name TEXT, vat_id TEXT, main_person_id TEXT, status TEXT)');
        $db->executeStatement('CREATE TABLE customer_person (id TEXT, customer_id TEXT, first_name TEXT, last_name TEXT, email TEXT)');
        $db->executeStatement('CREATE TABLE customer_contact (id TEXT, customer_id TEXT, kind TEXT, value TEXT)');
        $sources = ['identity' => new IdentityPalette($db), 'people' => new PersonPalette($db, $this->installation())];
        $staff = $this->search($this->provider($sources, 'users.read'), 'users', 'RENEE');
        self::assertSame(['1@example.org', '2@example.org', '3@example.org', '4@example.org', '5@example.org'], array_column($staff, 'meta'));
        self::assertSame(array_fill(0, 5, '/users'), array_column($staff, 'route'));
        $customers = $this->search($this->provider($sources, 'customers.read'), 'customers', 'example');
        self::assertSame(['0@example.org'], array_column($customers, 'meta'));
    }

    public function testSqlFiltersBeforeLimitingAndTreatsWildcardsLiterally(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE newsletter_subscriber (id INTEGER, name TEXT, email TEXT, status TEXT)');
        $source = new NewsletterPalette($db);

        for ($i = 0; $i < 60; ++$i) {
            $db->insert('newsletter_subscriber', ['id' => $i, 'name' => 'Reader', 'email' => $i . '@example.org', 'status' => 'active']);
        }
        $db->insert('newsletter_subscriber', ['id' => 60, 'name' => 'Été*?%_', 'email' => 'last@example.org', 'status' => 'active']);
        self::assertCount(50, iterator_to_array($source->candidates('newsletter', 'example')));
        self::assertSame([60], array_keys(iterator_to_array($source->candidates('newsletter', 'ete*?%_'))));
        self::assertSame([], iterator_to_array($source->candidates('newsletter', 'read*')));
        $db->insert('newsletter_subscriber', ['id' => 61, 'name' => "E\u{0301}te\u{0301}", 'email' => 'accent@example.org', 'status' => 'active']);
        self::assertSame([60, 61], array_keys(iterator_to_array($source->candidates('newsletter', 'ete'))));
    }

    public function testMessageBodyNeverMatchesAndInvalidInputDoesNotSpendTheBudget(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE contact_request (id INTEGER, subject TEXT, name TEXT, email TEXT, message TEXT, status TEXT, created_at TEXT)');
        $db->insert('contact_request', ['id' => 1, 'subject' => 'Hello', 'name' => 'Anna', 'email' => 'a@example.org', 'message' => 'private canary', 'status' => 'new']);
        $provider = $this->provider(['contact' => new ContactPalette($db)], 'contact.read');

        foreach ([' ', str_repeat('x', 101), "x\n"] as $invalid) {
            try {
                $this->search($provider, 'contact', $invalid);
                self::fail('Invalid input accepted');
            } catch (Rejected $error) {
                self::assertSame(Rejection::Validation, $error->reason);
            }
        }
        self::assertSame([], $this->search($provider, 'contact', 'canary'));
        self::assertSame([['title' => 'Hello', 'meta' => 'Anna · a@example.org', 'kind' => 'contact', 'route' => '/contact/requests/1']], $this->search($provider, 'contact', 'anna'));

        try {
            $this->search($provider, 'contact', 'other');
            self::fail('Budget ignored');
        } catch (Rejected $error) {
            self::assertSame(Rejection::RateLimited, $error->reason);
            self::assertGreaterThan(0, $error->retryAfter);
        }
    }

    public function testWithTheCustomerAreaAvailableCustomersAnswerTheScopeFromThePersonModel(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE app_user (id INTEGER, display_name TEXT, email TEXT, profiles TEXT, status TEXT)');
        $db->executeStatement('CREATE TABLE customer_number (issued TEXT, origin TEXT, owner_id TEXT)');
        $db->executeStatement("INSERT INTO customer_number VALUES ('10001', 'legacy', '0'), ('10002', 'legacy', '1'), ('P-3', 'record', 'a')");
        $db->executeStatement('CREATE TABLE customer (id TEXT, company_name TEXT, vat_id TEXT, main_person_id TEXT, status TEXT)');
        $db->executeStatement('CREATE TABLE customer_person (id TEXT, customer_id TEXT, first_name TEXT, last_name TEXT, email TEXT)');
        $db->executeStatement('CREATE TABLE customer_contact (id TEXT, customer_id TEXT, kind TEXT, value TEXT)');
        $db->insert('app_user', ['id' => 1, 'display_name' => 'Renée', 'email' => 'legacy@example.org', 'profiles' => '["ROLE_CUSTOMER"]', 'status' => 'active']);

        foreach (['a' => ['Renée', 'Zoë', 'named@example.org'], 'b' => [null, null, 'renee@example.org'], 'c' => ['Renée', null, 'trashed@example.org']] as $id => [$first, $last, $email]) {
            $db->insert('customer', ['id' => $id, 'main_person_id' => 'person-' . $id, 'status' => 'c' === $id ? 'trash' : 'active']);
            $db->insert('customer_person', ['id' => 'person-' . $id, 'customer_id' => $id, 'first_name' => $first, 'last_name' => $last, 'email' => $email]);
        }

        self::assertArrayHasKey('customers', new PersonPalette($db, $this->installation())->scopes('v4'));
        $identity = new IdentityPalette($db);
        self::assertSame(['users'], array_keys($identity->scopes('v4')));

        foreach (['10002' => '/customers/legacy/1', 'P-3' => '/customers/a'] as $query => $path) {
            $byNumber = $this->search($this->provider(['people' => new PersonPalette($db, $this->installation(true))], 'customers.read'), 'customers', (string) $query);
            self::assertSame([$path], array_column($byNumber, 'route'));
        }
        $found = $this->search($this->provider(['identity' => $identity, 'people' => new PersonPalette($db, $this->installation(true))], 'customers.read'), 'customers', 'RENEE');
        self::assertSame([
            ['title' => 'Renée', 'meta' => 'legacy@example.org', 'kind' => 'customers', 'route' => '/customers/legacy/1'],
            ['title' => 'Renée Zoë', 'meta' => 'named@example.org', 'kind' => 'customers', 'route' => '/customers/a'],
            ['title' => 'renee@example.org', 'meta' => '', 'kind' => 'customers', 'route' => '/customers/b'],
        ], $found);
    }

    private function v4Database(): Connection
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE page (id INTEGER, type TEXT, trashed INTEGER)');
        $db->executeStatement('CREATE TABLE page_translation (page_id INTEGER, title TEXT, locale TEXT, search_text TEXT)');
        $db->executeStatement('CREATE TABLE page_language_state (page_id INTEGER, locale TEXT, state TEXT)');
        $db->executeStatement('CREATE TABLE module_state (module_id TEXT, active INTEGER)');
        $db->executeStatement("INSERT INTO page VALUES (1, 'page', 0), (2, 'post', 0), (3, 'listing', 0)");
        $db->executeStatement("INSERT INTO page_translation VALUES (1, 'Test', 'en', 'test'), (2, 'Test post', 'en', 'test post'), (3, 'Test blog', 'en', 'test blog')");

        return $db;
    }

    /** The installation's module choices; `$person` makes the customer area available. */
    private function installation(bool $person = false): ModuleGate
    {
        $definitions = StarterModules::effective();
        $definitions[ModuleRegistry::CUSTOMER_ACCOUNT] = ['available' => $person] + $definitions[ModuleRegistry::CUSTOMER_ACCOUNT];
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn(null);

        return new ModuleGate($definitions, $states, new NullLogger());
    }

    /** @param array<string,PaletteSource> $sources */
    private function provider(array $sources, string $allowed, bool $enabled = true, string $model = 'v3'): PaletteProvider
    {
        $tokens = new TokenStorage();
        $tokens->setToken(new UsernamePasswordToken(new InMemoryUser('reader', null), 'staff'));
        $access = self::createStub(AuthorizationCheckerInterface::class);
        $access->method('isGranted')->willReturnCallback(static fn (string $permission): bool => $allowed === $permission);
        $definition = [
            'context'   => 'Test', 'core' => false, 'kind' => 'optional', 'requires' => [], 'default' => $enabled,
            'available' => true, 'actions' => [], 'always_actions' => [], 'always_actions_requires' => null,
            'routes'    => [], 'exempt' => [], 'scheduler_tasks' => [], 'messages' => [],
        ];
        $definitions = array_fill_keys(['pages', 'blog', 'contact', 'media', 'admin', 'customers', 'newsletter', 'project_hours'], $definition);
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn(null);
        $modules = new ModuleGate($definitions, $states, new NullLogger());
        $budget = new RateLimiterFactory(['id' => 'search', 'policy' => 'sliding_window', 'limit' => 2, 'interval' => '1 minute'], new InMemoryStorage());

        return new PaletteProvider($modules, $access, $tokens, $model, $budget, $sources);
    }

    /** @return list<array{title:string,meta:string,kind:string,route:string}> */
    private function search(PaletteProvider $provider, string $scope, string $q): array
    {
        return $provider->provide(new Get(), ['scope' => $scope], ['request' => new Request(['q' => $q])])->items;
    }
}
