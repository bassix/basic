<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\ModulePermissionCatalog;
use App\Core\Identity\Infrastructure\ProjectPermissionCatalog;
use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Shared\Application\MarkdownComments;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\ProjectPrivacy;
use App\Core\Shared\Application\ProjectRetention;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Infrastructure\Config\EnvironmentModuleServices;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Presentation\Api\ModuleSettingsController;
use App\Core\Shared\Presentation\Api\ModuleSettingsRoutesLoader;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\Yaml\Yaml;

/**
 * R-42-13: what a build-out may declare in `config/project/modules.yaml`, and what the container build refuses.
 *
 * @phpstan-import-type ModuleDefinition from ModuleManifest
 */
#[Group('critical')]
final class ProjectModulesTest extends TestCase
{
    private const string STARTER = __DIR__ . '/../../../config/modules.yaml';

    private const array ENTRY = [
        'context' => 'Services',
        'actions' => "['project.services.read']",
        'routes'  => "['/api/admin/project/services']",
        'privacy' => 'none',
    ];

    /** @var list<string> */
    private array $files = [];

    #[\Override]
    protected function tearDown(): void
    {
        foreach ($this->files as $file) {
            unlink($file);
        }
    }

    /** @return iterable<string, array{string, string}> */
    public static function invalidDependencies(): iterable
    {
        yield 'unknown' => ['core: false, requires: [missing]', 'missing'];

        yield 'three-module cycle' => ['core: false, requires: [third]', 'cycle'];

        yield 'cycle' => ['core: false, requires: [second]', 'cycle'];

        yield 'platform on optional' => ['core: true, requires: [second]', 'platform'];

        yield 'unknown kind' => ['core: false, kind: other', 'Invalid module kind'];

        yield 'conflicting alias' => ['core: true, kind: optional', 'Conflicting core and kind'];

        yield 'null requirements' => ['core: false, requires: null', 'lists'];
    }

    #[DataProvider('invalidDependencies')]
    public function testInvalidDependencyGraphFailsAtBuild(string $fields, string $reason): void
    {
        $manifest = $this->file("modules:\n  first: { context: First, default: true, actions: [], routes: [], $fields }\n  second: { context: Second, core: false, default: true, actions: [], routes: [], requires: [first] }\n  third: { context: Third, core: false, default: true, actions: [], routes: [], requires: [second] }\n");
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains($reason);
        ModuleManifest::load($manifest, '');
    }

    public function testLegacyStarterAndBuildOutOverrideKeepTheirKinds(): void
    {
        $manifest = $this->file("modules:\n  first: { context: First, core: true, default: true, actions: [], routes: [] }\n  second: { context: Second, core: false, default: true, actions: [], routes: [] }\n");
        $modules = ModuleManifest::load($manifest, $this->project('second', ['available' => 'false']));
        self::assertSame(['platform', 'optional'], array_column($modules, 'kind'));
        self::assertFalse($modules['second']['available']);
    }

    public function testProjectServiceDependenciesFollowStatisticsActivation(): void
    {
        $project = $this->file(<<<'YAML'
            modules:
              project_services: { context: Services, default: true, actions: [project.services.read], routes: [/api/admin/project/services], privacy: none, requires: [blog, project_reports] }
              project_reports: { context: Reports, kind: optional, default: true, actions: [], routes: [], privacy: none, requires: [statistics] }
            YAML);
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn(null);
        $gate = new ModuleGate(ModuleManifest::load(self::STARTER, $project), $states, new NullLogger());
        self::assertTrue($gate->isActive('project_services'));
        $disabled = self::createStub(ModuleStates::class);
        $disabled->method('active')->willReturnMap([['statistics', false]]);
        $off = new ModuleGate(ModuleManifest::load(self::STARTER, $project), $disabled, new NullLogger());
        self::assertFalse($off->isActive('project_services'));
        self::assertSame(['project_services'], array_column($gate->all(), 'usedBy', 'id')['project_reports']);
    }

    public function testAFragmentCannotBypassConfirmationThroughAnInstallationOverride(): void
    {
        $probe = self::createStub(ProjectRetention::class);
        $project = $this->project('project_services', ['privacy' => 'fragment', 'retained_probe' => $probe::class] + self::ENTRY);
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('requires explicit activation');
        ModuleManifest::load(self::STARTER, $project, $this->project('project_services', ['default' => 'true']));
    }

    #[TestWith([null])]
    #[TestWith(['[ref]: https://example.org'])]
    public function testMissingOrInvisibleTranslationRefusesActivationBeforeStateAndAudit(?string $translation): void
    {
        $probe = self::createStub(ProjectRetention::class);
        $project = $this->project('project_services', ['privacy' => 'fragment', 'retained_probe' => $probe::class, 'provider' => '[support.example.org]', 'personal_data' => 'true'] + self::ENTRY);
        $modules = ModuleManifest::load(self::STARTER, $project);
        self::assertSame(['support.example.org'], $modules['project_services']['fragment']['provider'] ?? null);
        $markdown = self::createStub(MarkdownRenderer::class);
        $markdown->method('toSafeHtml')->willReturnCallback(static fn (string $text): string => 'English only.' === $text ? $text : '');
        $privacy = new ProjectPrivacy(new SiteLanguages(['en', 'de']), new LegalMarkdown($markdown, self::createStub(MarkdownComments::class)), ['project_services' => [
            'texts' => array_filter(['en' => 'English only.', 'de' => $translation], is_string(...)), 'providers' => ['support.example.org'],
        ]], ['project_services' => $probe]);
        $states = self::createMock(ModuleStates::class);
        $states->expects(self::never())->method('save');
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::never())->method('info');
        $gate = new ModuleGate($modules, $states, $logger, projects: $privacy);
        $this->expectExceptionObject(new Rejected(Rejection::ModuleDisclosureRequired));
        $gate->change('project_services', true);
    }

    public function testThirdPartyServiceNeedsAFragmentWithAProviderHost(): void
    {
        $probe = self::createStub(ProjectRetention::class);
        $entry = [
            'privacy'        => 'fragment',
            'retained_probe' => $probe::class,
            'services'       => '{ support: { kind: external, provider: third_party } }',
        ] + self::ENTRY;
        self::assertStringContainsString('provider host', (string) $this->refusal(self::STARTER, $this->project('project_services', $entry)));
        $modules = ModuleManifest::load(self::STARTER, $this->project('project_services', ['provider' => '[support.example.org]'] + $entry));
        self::assertSame('third_party', $modules['project_services']['services']['support']['provider'] ?? null);
        self::assertSame(['support.example.org'], $modules['project_services']['fragment']['provider'] ?? null);
    }

    public function testAvailabilityNeverConsultsALiveReaderOrReturnsOtherFields(): void
    {
        $store = $this->createMock(ModuleSettings::class);
        $store->expects(self::never())->method('read');
        $store->expects(self::once())->method('all')->willReturn([
            'project_services' => ['open' => true, 'reason' => 'private canary'],
        ]);
        $response = new ModuleSettingsController()->availability('project_services', 'open', $store);
        self::assertSame('{"available":true}', $response->getContent());
        self::assertTrue($response->headers->hasCacheControlDirective('no-store'));
    }

    public function testProjectSettingsUseOwnedRoutesAndExposeOnlyTheDeclaredFlag(): void
    {
        $entry = [
            'actions'      => '[project.services.read, project.services.write]',
            'routes'       => '[/api/admin/project/services, /api/project/services]',
            'services'     => '[calendar]',
            'settings'     => '{ open: [bool, false], limit: [int, 5, 1, 10] }',
            'public_route' => 'open',
        ] + self::ENTRY;
        $modules = ModuleManifest::load(self::STARTER, $this->project('project_services', $entry));
        $services = $modules['project_services']['services'] ?? [];
        self::assertSame(['calendar'], array_keys($services));
        self::assertSame('external', $services['calendar']['kind']);
        self::assertSame('own', $services['calendar']['provider']);
        self::assertFalse($services['calendar']['required']);
        self::assertTrue($services['calendar']['project']);
        $routes = new ModuleSettingsRoutesLoader($modules)->load('module_settings');
        $write = $routes->get('project_services_settings_write');
        self::assertSame('/api/admin/project/services/settings', $write?->getPath());
        self::assertSame(['PUT'], $write->getMethods());
        self::assertTrue($write->getDefault('_fresh_password'));
        self::assertSame('project.services.write', $write->getDefault('_action'));
        self::assertSame('project.services.read', $routes->get('project_services_settings_read')?->getDefault('_action'));
        $public = $routes->get('project_services_availability');
        self::assertSame('/api/project/services', $public?->getPath());
        self::assertSame(['GET'], $public->getMethods());
        self::assertSame('open', $public->getDefault('field'));
        self::assertSame('project_services', $public->getDefault('id'));
    }

    #[TestWith(['services', '[a, a]'])]
    #[TestWith(['services', '[bad_name]'])]
    #[TestWith(['services', '[https://invalid.example]'])]
    #[TestWith(['settings', '{ open: [bool, 1] }'])]
    #[TestWith(['settings', '{ open: [bool, "%parameter%"] }'])]
    #[TestWith(['public_route', 'limit'])]
    #[TestWith(['routes', '[/api/admin/project/services]'])]
    #[TestWith(['actions', '[project.services.read]'])]
    public function testInvalidContributionsFailAtBuild(string $key, string $value): void
    {
        $entry = [$key => $value] + [
            'actions'      => '[project.services.read, project.services.write]',
            'routes'       => '[/api/admin/project/services, /api/project/services]',
            'settings'     => '{ open: [bool, false], limit: [int, 5, 1, 10] }',
            'public_route' => 'open',
        ] + self::ENTRY;
        $this->expectException(\InvalidArgumentException::class);
        ModuleManifest::load(self::STARTER, $this->project('project_services', $entry));
    }

    public function testServicesAreAdditiveAndTheRegistryIncludesOffModules(): void
    {
        $starter = $this->file(<<<'YAML'
            modules:
              email: { default: true }
              newsletter:
                default: false
                services:
                  queue: { kind: brought, provider: own, group: jobs, port: 8080, egress: true, health: /live, ready: /v1/ready, timeout: 120, required: false }
            YAML);
        $project = $this->file(<<<'YAML'
            modules:
              newsletter:
                services:
                  archive: { kind: external, provider: third_party, links: [api, docs] }
              project_reports:
                context: Reports
                actions: []
                routes: []
                privacy: none
                services:
                  render: { kind: brought, provider: own, port: 9000, links: [web] }
            YAML);
        $modules = ModuleManifest::load($starter, $project);
        $services = new EnvironmentModuleServices($modules)->all();
        self::assertSame(['queue', 'archive', 'render'], array_column(array_column($services, 'service'), 'name'));
        self::assertSame([
            'project' => false, 'kind' => 'brought', 'provider' => 'own', 'required' => false,
            'health'  => '/live', 'ready' => '/v1/ready', 'timeout' => 120,
            'links'   => [], 'group' => 'jobs', 'port' => 8080, 'egress' => true,
        ], $services[0]['service']->declaration);
        self::assertTrue($services[0]['configured']);
        self::assertSame([], $services[0]['missing']);
        self::assertSame('APP_SERVICE_NEWSLETTER_QUEUE_TOKEN', $services[0]['service']->tokenKey());
        self::assertSame('http://newsletter-queue:8080', $services[0]['service']->broughtAddress());
        self::assertSame(['PROJECT_NEWSLETTER_ARCHIVE_URL', 'PROJECT_NEWSLETTER_ARCHIVE_LINK_API', 'PROJECT_NEWSLETTER_ARCHIVE_LINK_DOCS'], $services[1]['service']->addressKeys());
        self::assertSame('PROJECT_NEWSLETTER_ARCHIVE_TOKEN', $services[1]['service']->tokenKey());
        self::assertNull($services[1]['service']->broughtAddress());
        self::assertSame(['PROJECT_PROJECT_REPORTS_RENDER_LINK_WEB'], $services[2]['service']->addressKeys());
        self::assertSame('http://project-reports-render:9000', $services[2]['service']->broughtAddress());
        self::assertSame('project_reports', $services[2]['service']->module);
        self::assertSame(['queue'], array_keys(ModuleManifest::load($starter, $project, starterPinned: true)['newsletter']['services'] ?? []));
    }

    /** @return iterable<string, array{string,string}> */
    public static function refusedServices(): iterable
    {
        yield 'unknown key' => ['url: https://canary.invalid', 'unknown service key'];

        yield 'unknown link' => ['links: [admin]', 'web, api and docs'];

        yield 'duplicate link' => ['links: [web, web]', 'distinct links'];

        yield 'large timeout' => ['timeout: 121', '1 to 120 seconds'];

        yield 'zero timeout' => ['timeout: 0', '1 to 120 seconds'];

        yield 'wrong required type' => ['required: 1', 'booleans'];

        yield 'wrong egress type' => ['egress: null', 'booleans'];

        yield 'absolute health' => ['health: https://canary.invalid', 'local paths'];

        yield 'authority in ready' => ['ready: //canary', 'local paths'];

        yield 'port' => ['port: 65536', 'port'];

        yield 'group' => ['group: ../bad', 'group'];
    }

    #[DataProvider('refusedServices')]
    public function testInvalidServiceFieldsFailAtBuild(string $field, string $reason): void
    {
        $project = $this->project('blog', ['services' => "{ search: { kind: external, provider: own, $field } }"]);
        $message = $this->refusal(self::STARTER, $project);
        self::assertNotNull($message);
        self::assertStringContainsString($reason, $message);
        self::assertStringNotContainsString('canary', $message);
    }

    public function testServiceOwnershipAndPrivacyAreCheckedBeforeOverrides(): void
    {
        $external = '{ kind: external, provider: own }';
        $third = '{ search: { kind: external, provider: third_party } }';
        $starter = $this->project('blog', ['default' => 'true', 'services' => "{ search: $external }"]);
        $duplicate = $this->project('blog', ['services' => "{ search: $external }"]);
        self::assertSame('Service blog.search is already declared.', $this->refusal($starter, $duplicate));
        self::assertStringContainsString('Invalid service name', (string) $this->refusal($starter, $this->project('blog', ['services' => "{ Bad: $external }"])));
        self::assertStringContainsString('must be external', (string) $this->refusal($starter, $this->project('blog', ['services' => '{ other: { kind: brought, provider: own } }'])));
        self::assertStringContainsString('privacy: none', (string) $this->refusal(self::STARTER, $this->project('blog', ['services' => $third])));
        self::assertStringContainsString('privacy: none', (string) $this->refusal(self::STARTER, $this->project('project_services', self::ENTRY + ['services' => $third])));
        self::assertStringContainsString('port', (string) $this->refusal(self::STARTER, $this->project('project_services', self::ENTRY + ['services' => '{ other: { kind: brought, provider: own } }'])));
        $this->expectExceptionMessageIsOrContains('Installation overrides cannot declare services');
        ModuleManifest::load(self::STARTER, '', $duplicate);
    }

    public function testAddressesAndSecretsNeverEnterTheRegistryResultOrDiagnostics(): void
    {
        $project = $this->project('blog', ['services' => '{ probe2119: { kind: external, provider: own, links: [web] } }']);
        $call = 'PROJECT_BLOG_PROBE2119_URL';
        $link = 'PROJECT_BLOG_PROBE2119_LINK_WEB';
        $secret = 'PROJECT_BLOG_PROBE2119_TOKEN';
        $log = $this->file('');
        $previous = ini_set('error_log', $log);
        self::assertNotFalse($previous);
        $server = $_SERVER;
        $process = [$call => getenv($call), $link => getenv($link), $secret => getenv($secret)];

        try {
            foreach ($process as $key => $value) {
                putenv($key);
            }
            $_SERVER[$call] = $_SERVER[$link] = '';
            $_SERVER[$secret] = 'secret-canary';
            $registry = new EnvironmentModuleServices(ModuleManifest::load(self::STARTER, $project));
            $state = $registry->all()[0];
            self::assertFalse($state['configured']);
            self::assertSame([$call, $link], $state['missing']);
            self::assertSame([], $state['invalid']);
            $_SERVER[$call] = 'http://canary:8080';
            self::assertSame([$link], $registry->all()[0]['missing']);
            $_SERVER[$link] = 'https://canary.invalid/help';
            self::assertTrue($registry->all()[0]['configured']);
            self::assertStringNotContainsString('canary', serialize($registry->all()));

            $_SERVER[$link] = 'https://canary.invalid/@team/guide';
            self::assertTrue($registry->all()[0]['configured']);

            foreach (['https://user:canary@host', 'https://canary@host', 'https://:@canary', 'https://@canary', 'https://canary?', 'https://canary#', 'ftp://canary', 'https://canary/?q=x', 'https://canary/#x', "http://canary\n", 'canary'] as $bad) {
                $_SERVER[$call] = $_SERVER[$link] = $bad;
                $state = $registry->all()[0];
                self::assertFalse($state['configured']);
                self::assertSame([$call, $link], $state['invalid']);
                self::assertSame([], $state['missing']);
                self::assertStringNotContainsString('canary', serialize($state));
            }
            self::assertSame('', file_get_contents($log));
        } finally {
            foreach ($process as $key => $value) {
                putenv(false === $value ? $key : $key . '=' . $value);
            }
            $_SERVER = $server;

            ini_set('error_log', $previous);
        }
    }

    public function testAddressLookupUsesProcessThenServerThenEnv(): void
    {
        $project = $this->project('blog', ['services' => '{ lookup2119: { kind: external, provider: own } }']);
        $registry = new EnvironmentModuleServices(ModuleManifest::load(self::STARTER, $project));
        $key = 'PROJECT_BLOG_LOOKUP2119_URL';
        $previous = getenv($key);
        $server = $_SERVER;
        $env = $_ENV;

        try {
            $_ENV[$key] = 'https://canary.invalid';
            $_SERVER[$key] = 'invalid-canary';
            putenv($key . '=');
            self::assertSame([$key], $registry->all()[0]['missing']);
            putenv($key . '=https://process-canary.invalid');
            self::assertTrue($registry->all()[0]['configured']);
            putenv($key);
            self::assertSame([$key], $registry->all()[0]['invalid']);
            unset($_SERVER[$key]);
            self::assertTrue($registry->all()[0]['configured']);
            self::assertStringNotContainsString('canary', serialize($registry->all()));
        } finally {
            putenv(false === $previous ? $key : $key . '=' . $previous);
            $_SERVER = $server;
            $_ENV = $env;
        }
    }

    public function testUnknownJobNamesTheMissingClass(): void
    {
        $project = $this->project('project_services', self::ENTRY + ['scheduler_tasks' => "['MissingTask']"]);
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('MissingTask');
        ModuleManifest::load(self::STARTER, $project);
    }

    public function testAProjectCannotClaimAnAlreadyOwnedMessage(): void
    {
        $project = $this->project('project_services', self::ENTRY + ['messages' => "['App\\Core\\Contact\\Application\\ContactRequestReceived']"]);
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('Multiple owners');
        ModuleManifest::load(self::STARTER, $project);
    }

    public function testADeclaredModuleIsAvailableAndOffAndGatedLikeAStarterModule(): void
    {
        $modules = ModuleManifest::load(self::STARTER, $this->project('project_services', self::ENTRY));
        $expected = [
            'context'                 => 'Services',
            'core'                    => false,
            'kind'                    => 'optional',
            'requires'                => [],
            'default'                 => false,
            'available'               => true,
            'actions'                 => ['project.services.read'],
            'always_actions'          => [],
            'always_actions_requires' => null,
            'routes'                  => ['/api/admin/project/services'],
            'exempt'                  => [],
            'messages'                => [],
            'scheduler_tasks'         => [],
        ];
        self::assertSame($expected, $modules['project_services']);
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn(null);
        $gate = new ModuleGate($modules, $states, new NullLogger());

        self::assertFalse($gate->isActive('project_services'));
        self::assertFalse($gate->allowsPath('/api/admin/project/services/items'));
        self::assertTrue($gate->allowsPath('/api/admin/project/servicesx'), 'A neighbouring name is another address.');
        self::assertSame(['users.read'], $gate->filterActions(['project.services.read', 'users.read']));
        self::assertSame('project', array_column($gate->all(), 'origin', 'id')['project_services']);
        self::assertSame('starter', array_column($gate->all(), 'origin', 'id')['newsletter']);
    }

    public function testABuildOutSetsTheDefaultOfItsModuleAndMayAddAPublicPrefix(): void
    {
        $entry = ['default' => 'true', 'routes' => "['/api/admin/project/services', '/api/project/services']"] + self::ENTRY;

        $module = ModuleManifest::load(self::STARTER, $this->project('project_services', $entry))['project_services'];

        self::assertTrue($module['default']);
        self::assertSame(['/api/admin/project/services', '/api/project/services'], $module['routes']);
    }

    public function testAnInstallationOverrideChangesOnlyAvailabilityAndDefaultOfADeclaredModule(): void
    {
        $project = $this->project('project_services', self::ENTRY);

        $module = ModuleManifest::load(self::STARTER, $project, $this->project('project_services', ['default' => 'true']))['project_services'];

        self::assertTrue($module['default']);
        self::assertSame(['project.services.read'], $module['actions']);
    }

    /** @return iterable<string, array{string, list<string>}> a key and the modules it makes available */
    public static function acceptedHostKeys(): iterable
    {
        yield 'empty' => ['', []];

        yield 'blank' => ['  ', []];

        yield 'one id' => ['comments', ['comments']];

        yield 'blanks and a duplicate' => [' comments ,comments', ['comments']];

        yield 'two distinct ids' => ['comments,widgets', ['comments', 'widgets']];
    }

    /** @param list<string> $made */
    #[DataProvider('acceptedHostKeys')]
    public function testTheHostKeyMakesAvailableButSwitchesNothingOn(string $list, array $made): void
    {
        $starter = $this->starterWithholding(['comments', 'widgets']);
        $project = $this->project('project_services', self::ENTRY);
        $before = ModuleManifest::load($starter, $project);
        $after = ModuleManifest::load($starter, $project, null, available: $list);

        foreach (['comments', 'widgets'] as $id) {
            self::assertSame(\in_array($id, $made, true), $after[$id]['available'], $id);
            self::assertSame([...$before[$id], 'available' => $after[$id]['available']], $after[$id], 'Only availability changes.');
        }
        self::assertSame($this->activeIds($before), $this->activeIds($after), 'Active before and after are the same modules.');
    }

    public function testABuildOutsOwnAvailableFalseIsNeverOverriddenByTheHostKey(): void
    {
        $project = $this->file("modules:\n    comments: { available: false }\n");

        self::assertFalse(ModuleManifest::load(self::STARTER, $project, null, available: 'comments')['comments']['available']);
    }

    /** @return iterable<string, array{string, string}> a key and the start of the refusal it earns */
    public static function refusedHostKeys(): iterable
    {
        yield 'a module the starter already makes available' => ['statistics', 'is already available;'];

        yield 'a module that is on by default here' => ['widgets_on', 'is on by default here'];

        yield 'an id the starter does not know' => ['no_such_module', 'is not a starter module'];

        yield 'a project module' => ['project_services', 'is not a starter module'];

        yield 'an uppercase id' => ['Comments', 'must be a comma-separated list'];

        yield 'a path' => ['../comments', 'must be a comma-separated list'];

        yield 'an empty entry' => ['comments,,widgets', 'must be a comma-separated list'];

        yield 'a trailing comma' => ['comments,', 'must be a comma-separated list'];

        yield 'an id that is too long' => [str_repeat('a', 33), 'must be a comma-separated list'];
    }

    #[DataProvider('refusedHostKeys')]
    public function testTheHostKeyRefusesWhatItMayNotName(string $list, string $message): void
    {
        $starter = $this->starterWithholding(['comments', 'widgets', 'widgets_on'], ['widgets_on']);

        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/^APP_MODULES_AVAILABLE[: ].*' . preg_quote($message, '/') . '/');

        ModuleManifest::load($starter, $this->project('project_services', self::ENTRY), null, available: $list);
    }

    /** The review case of #2068: a build-out switched a default-on starter module off; the key must not bring it back. */
    public function testTheKeyCannotActivateAModuleThatABuildOutSwitchedOff(): void
    {
        $project = $this->file("modules:\n    newsletter: { available: false }\n");
        $off = ModuleManifest::load(self::STARTER, $project);
        self::assertNotContains('newsletter', $this->activeIds($off));

        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/' . preg_quote('is already available;', '/') . '/');

        ModuleManifest::load(self::STARTER, $project, null, available: 'newsletter');
    }

    public function testAProjectFileThatTurnsAModuleOnByDefaultMakesTheKeyRefuseIt(): void
    {
        $project = $this->file("modules:\n    comments: { default: true }\n");

        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/' . preg_quote('is on by default here', '/') . '/');

        ModuleManifest::load(self::STARTER, $project, null, available: 'comments');
    }

    /** @return iterable<string, array{string, array<string, string>}> */
    public static function refused(): iterable
    {
        yield 'no privacy statement' => ['project_services', array_diff_key(self::ENTRY, ['privacy' => true])];

        yield 'a privacy fragment without a retention probe' => ['project_services', ['privacy' => 'fragment'] + self::ENTRY];

        yield 'personal data without a fragment' => ['project_services', ['personal_data' => 'true'] + self::ENTRY];

        yield 'provider without a fragment' => ['project_services', ['provider' => '[support.example.org]'] + self::ENTRY];

        yield 'provider with credentials' => ['project_services', ['privacy' => 'fragment', 'provider' => '[user@example.org]', 'retained_probe' => ProjectRetention::class] + self::ENTRY];

        yield 'wrong probe type' => ['project_services', ['privacy' => 'fragment', 'retained_probe' => ModuleGate::class] + self::ENTRY];

        yield 'core' => ['project_services', ['core' => 'true'] + self::ENTRY];

        yield 'an unknown key' => ['project_services', ['settings' => 'true'] + self::ENTRY];

        yield 'the action of a starter module' => ['project_services', ['actions' => "['users.read']"] + self::ENTRY];

        yield 'the action of another project module' => ['project_services', ['actions' => "['project.other.read']"] + self::ENTRY];

        yield 'an action that is only the namespace' => ['project_services', ['actions' => "['project.services']"] + self::ENTRY];

        yield 'a malformed verb' => ['project_services', ['actions' => "['project.services.read-all']"] + self::ENTRY];

        yield 'a starter route' => ['project_services', ['routes' => "['/api/admin/users']"] + self::ENTRY];

        yield 'the route of a neighbouring name' => ['project_services', ['routes' => "['/api/admin/project/servicesx']"] + self::ENTRY];

        yield 'a separator in the name' => ['project_my_services', self::ENTRY];

        yield 'a name of 25 characters' => ['project_' . str_repeat('a', 25), self::ENTRY];

        yield 'a context that is no class folder' => ['project_services', ['context' => 'services'] + self::ENTRY];
    }

    /** @param array<string, string> $entry */
    #[DataProvider('refused')]
    public function testTheContainerBuildRefuses(string $id, array $entry): void
    {
        $project = $this->project($id, $entry);

        $this->expectException(\InvalidArgumentException::class);

        ModuleManifest::load(self::STARTER, $project);
    }

    /** @return iterable<string, array{array<string, string>}> */
    public static function exceptions(): iterable
    {
        yield 'an action it would keep' => [['always_actions' => "['project.services.read']"]];

        yield 'the holder rule of a kept action' => [['always_actions_requires' => 'project.services.read']];

        yield 'a route it would keep' => [['exempt' => "[{ pattern: '#^/api/admin/project/services/export$#', methods: [GET] }]"]];
    }

    /** @param array<string, string> $exception */
    #[DataProvider('exceptions')]
    public function testAProjectModuleKeepsNoActionAndNoRouteWhileItIsOff(array $exception): void
    {
        $project = $this->project('project_services', $exception + self::ENTRY);

        self::assertSame('A project module keeps no action and no route while it is off.', $this->refusal(self::STARTER, $project));
    }

    /** @return iterable<string, array{string, string, string, bool}> */
    public static function starterEntries(): iterable
    {
        yield 'outside the namespace' => ['shop', 'shop.read', '/api/admin/shop', true];

        yield 'an id in it' => ['project_shop', 'shop.read', '/api/admin/shop', false];

        yield 'an action in it' => ['shop', 'project.shop.read', '/api/admin/shop', false];

        yield 'an admin route in it' => ['shop', 'shop.read', '/api/admin/project/shop', false];

        yield 'the root of its admin routes' => ['shop', 'shop.read', '/api/admin/project', false];

        yield 'a public route in it' => ['shop', 'shop.read', '/api/project/shop', false];
    }

    #[DataProvider('starterEntries')]
    public function testAStarterModuleClaimsNothingInTheNamespace(string $id, string $action, string $route, bool $accepted): void
    {
        $entry = \sprintf("%s: { context: Shop, core: false, default: false, actions: [[%s]], routes: ['%s'] }", $id, $action, $route);

        $refusal = $this->refusal($this->file("modules:\n    " . $entry . "\n"), __FILE__ . '.absent');

        self::assertSame($accepted ? null : 'A starter module claims nothing in the namespace of project modules.', $refusal);
    }

    /** @return iterable<string, array{list<string>, bool}> */
    public static function grants(): iterable
    {
        yield 'the same actions, beside grants outside any module' => [['project.services.read', 'project.records.write'], true];

        yield 'a manifest action nobody is granted' => [['project.records.write'], false];

        yield 'a granted action the manifest does not withdraw' => [['project.services.read', 'project.services.write'], false];

        yield 'an undeclared grant with a malformed verb under its prefix' => [['project.services.read', 'project.services.read-all'], false];
    }

    /** @param list<string> $granted */
    #[DataProvider('grants')]
    public function testManifestAndPermissionFileNameTheSameActions(array $granted, bool $accepted): void
    {
        $modules = ModuleManifest::load(self::STARTER, $this->project('project_services', self::ENTRY));
        $refusal = null;

        try {
            ModuleManifest::assertGranted($modules, $granted);
        } catch (\InvalidArgumentException $error) {
            $refusal = $error->getMessage();
        }

        self::assertSame($accepted ? null : 'The actions of a project module and its grants in the project permission file differ.', $refusal);
    }

    /** Behind the build check: the gate alone withdraws a grant that slipped past it, read by its name from the catalogue. */
    public function testWhileOffNoProfileHoldsAnyActionUnderItsPrefix(): void
    {
        $whileOn = $this->effectiveActions(true);

        $whileOff = $this->effectiveActions(false);

        $underPrefix = static fn (string $action): bool => str_starts_with($action, 'project.services.');
        self::assertSame(['project.services.read', 'project.services.read-all'], array_values(array_filter($whileOn, $underPrefix)));
        self::assertSame([], array_values(array_filter($whileOff, $underPrefix)));
        self::assertContains('project.records.write', $whileOff, 'A grant outside any module stays.');
    }

    /**
     * What every profile holds through the effective catalogue, with grants the build check would refuse.
     *
     * @return list<string>
     */
    private function effectiveActions(bool $active): array
    {
        $modules = ModuleManifest::load(self::STARTER, $this->project('project_services', self::ENTRY));
        $granted = [Profile::Editorial->value => ['project.services.read', 'project.services.read-all', 'project.records.write']];
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturnCallback(static fn (string $id): ?bool => 'project_services' === $id ? $active : null);
        $gate = new ModuleGate($modules, $states, new NullLogger());
        $catalog = new ModulePermissionCatalog(new ProjectPermissionCatalog(new CorePermissionCatalog(), $granted), $gate);

        return $catalog->actionsFor(...Profile::cases());
    }

    private function refusal(string $manifest, string $project): ?string
    {
        try {
            ModuleManifest::load($manifest, $project);
        } catch (\InvalidArgumentException $error) {
            return $error->getMessage();
        }

        return null;
    }

    /**
     * The starter manifest with the given modules withheld (available: false, default on only for $defaultOn) and some
     * of them added as copies of the comments entry, so that two modules can be withheld.
     *
     * @param list<string> $withheld
     * @param list<string> $defaultOn
     */
    private function starterWithholding(array $withheld, array $defaultOn = []): string
    {
        $data = Yaml::parseFile(self::STARTER, Yaml::PARSE_CONSTANT);

        foreach ($withheld as $id) {
            $entry = $data['modules'][$id] ?? ['context' => 'Widgets', 'core' => false, 'actions' => [[]], 'routes' => []];
            $data['modules'][$id] = [...$entry, 'available' => false, 'default' => \in_array($id, $defaultOn, true)];
        }

        return $this->file(Yaml::dump($data, 8, 2));
    }

    /**
     * @param array<string, ModuleDefinition> $modules
     *
     * @return list<string>
     */
    private function activeIds(array $modules): array
    {
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn(null);

        return new ModuleGate($modules, $states, new NullLogger())->activeIds();
    }

    /** @param array<string, string> $entry YAML flow values by key */
    private function project(string $id, array $entry): string
    {
        $pairs = array_map(static fn (string $key, string $value): string => $key . ': ' . $value, array_keys($entry), $entry);

        return $this->file(\sprintf("modules:\n    %s: { %s }\n", $id, implode(', ', $pairs)));
    }

    private function file(string $yaml): string
    {
        $file = tempnam(sys_get_temp_dir(), 'basic-project-modules-');
        self::assertIsString($file);
        file_put_contents($file, $yaml);
        $this->files[] = $file;

        return $file;
    }
}
