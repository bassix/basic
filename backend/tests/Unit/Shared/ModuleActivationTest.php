<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Insights\Infrastructure\SettingsUsagePolicy;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModulePrivacy;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;

/** @phpstan-import-type ModuleDefinition from ModuleManifest */
#[Group('critical')]
final class ModuleActivationTest extends TestCase
{
    use \App\Tests\Support\StatisticsModules;

    #[TestWith([null, null, true])]
    #[TestWith([false, null, true])]
    #[TestWith([false, true, true])]
    #[TestWith([true, null, true])]
    #[TestWith([true, false, false])]
    public function testStatisticsUsesOnlyModuleStateWithoutWriting(?bool $usage, ?bool $module, bool $expected): void
    {
        $settings = new Settings('Site', 'en', ['en'], 'UTC');

        if (null !== $usage) {
            $settings->changeUsage($usage, 125, false);
        }
        $states = self::createMock(ModuleStates::class);
        $states->method('active')->willReturnCallback(static fn (string $id): ?bool => 'statistics' === $id ? $module : null);
        $states->expects(self::never())->method('save');
        $gate = new ModuleGate($this->definitions(), $states, new NullLogger());
        $policy = new SettingsUsagePolicy(self::createStub(ModuleSettings::class), $gate, self::siteSetup());
        self::assertSame($expected, $gate->isActive('statistics'));
        self::assertSame($expected, $policy->enabled());
        self::assertSame($expected, \in_array('statistics', $gate->activeIds(), true));
        self::assertSame($usage, $settings->usageEnabled);
    }

    public function testExplicitStatisticsCommandWinsAfterReloadWithoutReactivationOrChangingLegacyPreferences(): void
    {
        $settings = new Settings('Site', 'en', ['en'], 'UTC');
        $settings->changeUsage(false, 125, false);
        $site = self::createStub(SiteRepository::class);
        $site->method('settings')->willReturn($settings);
        $states = new class() implements ModuleStates {
            /** @var array<string, bool> */
            public array $choices = ['statistics' => false];
            public function active(string $id): ?bool
            {
                return $this->choices[$id] ?? null;
            }
            public function save(string $id, bool $active): void
            {
                $this->choices[$id] = $active;
            }
        };
        $gate = new ModuleGate($this->definitions(), $states, new NullLogger());
        self::assertFalse($gate->isActive('statistics'));
        $gate->change('statistics', true, 'admin');
        $reloaded = new ModuleGate($this->definitions(), $states, new NullLogger());
        self::assertTrue($reloaded->isActive('statistics'));
        self::assertFalse($settings->usageEnabled);
        self::assertSame(125, $settings->usageRetentionDays);
        self::assertFalse($settings->usageRespectPrivacySignals);
        $unavailable = $this->definitions();

        if (!isset($unavailable['statistics'])) {
            self::fail('The starter defines the statistics module.');
        }
        $unavailable['statistics']['available'] = false;
        self::assertFalse(new ModuleGate($unavailable, $states, new NullLogger())->isActive('statistics'));
        self::assertTrue($states->active('statistics'), 'Availability never overwrites the saved activation.');
        self::assertTrue($reloaded->isActive('statistics'));
        $reloaded->change('statistics', false, 'admin');
        $settings->changeUsage(true, 125, false);
        self::assertFalse(new ModuleGate($this->definitions(), $states, new NullLogger())->isActive('statistics'));
        self::assertFalse(new ModuleGate($unavailable, $states, new NullLogger())->isActive('statistics'));
        self::assertFalse($states->active('statistics'));
    }

    public function testAnInactiveRequirementBlocksRoutesAndActions(): void
    {
        $definitions = $this->definitions();
        $contact = $definitions['contact'] ?? self::fail('Missing Contact module.');
        $definitions['contact'] = [...$contact, 'requires' => ['email', 'customers']];
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn(null);
        $gate = new ModuleGate($definitions, $states, new NullLogger());
        self::assertFalse($gate->isActive('contact'));
        self::assertFalse($gate->allowsPath('/api/contact'));
        self::assertSame([], $gate->filterActions(['contact.read']));
    }

    public function testBlogDependencySuppressesCommentsAndRestoresTheirStoredChoice(): void
    {
        $blog = false;
        $states = self::createMock(ModuleStates::class);
        $states->method('active')->willReturnCallback(static function (string $id) use (&$blog): ?bool {
            return match ($id) {
                'blog' => $blog, 'comments' => true, default => null
            };
        });
        $states->expects(self::never())->method('save');
        $definitions = $this->definitions();

        if (!isset($definitions['comments'])) {
            self::fail('The starter defines the comments module.');
        }
        $definitions['comments']['available'] = true;
        $gate = new ModuleGate($definitions, $states, new NullLogger());
        self::assertFalse($gate->isActive('comments'));
        self::assertFalse($gate->allowsPath('/api/comments'));
        self::assertNotContains('comments.moderate', $gate->filterActions(['comments.read', 'comments.moderate']));
        self::assertContains('comments.read', $gate->filterActions(['comments.read']));
        $blog = true;
        self::assertTrue($gate->isActive('comments'));
        self::assertTrue($states->active('comments'));
        self::assertFalse(new ModuleGate($definitions, $states, new NullLogger(), 'v3')->isActive('comments'));
    }

    public function testMissingDisclosureRejectsBeforeAnyStateOrAuditWrite(): void
    {
        $states = self::createMock(ModuleStates::class);
        $states->expects(self::never())->method('save');
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::never())->method('info');
        $privacy = self::createMock(ModulePrivacy::class);
        $privacy->expects(self::once())->method('requireDisclosure')->with('newsletter')->willThrowException(new Rejected(Rejection::ModuleDisclosureRequired));
        $gate = new ModuleGate($this->definitions(), $states, $logger, privacy: $privacy);
        $this->expectExceptionObject(new Rejected(Rejection::ModuleDisclosureRequired));
        $gate->change('newsletter', true, 'admin');
    }

    public function testSecurityCannotChangeActivationEvenWithTheLegacyAcknowledgement(): void
    {
        $settings = new Settings('Site', 'en', ['en'], 'UTC');
        $site = self::createMock(SiteRepository::class);
        $site->method('settings')->willReturn($settings);
        $site->expects(self::never())->method('saveSettings');
        $states = self::createMock(ModuleStates::class);
        $states->method('active')->willReturn(false);
        $states->expects(self::never())->method('save');
        $gate = new ModuleGate($this->definitions(), $states, new NullLogger());
        $legal = self::createStub(\App\Core\Site\Application\LegalContent::class);
        $admin = new \App\Core\Site\Application\AdministerSettings($site, $legal, new \Symfony\Component\Lock\LockFactory(new \Symfony\Component\Lock\Store\InMemoryStore()), $gate, new SettingsUsagePolicy(self::createStub(ModuleSettings::class), $gate, self::siteSetup()));
        $area = $admin->read('security');
        self::assertNotNull($area);
        unset($area['usagePrivacy']);
        $area['usage']['enabled'] = true;
        $area['confirmUsage'] = true;
        $before = get_object_vars($settings);

        try {
            $admin->replace('security', $area);
            self::fail('Security is not an activation command.');
        } catch (Rejected $error) {
            self::assertSame([['field' => 'usage.enabled', 'code' => 'module_command_required']], $error->violations);
            self::assertSame($before, get_object_vars($settings));
        }
    }

    #[TestWith(['v3', true, true, 'unavailable', null])]
    #[TestWith(['v4', false, true, 'unavailable', 'blog'])]
    #[TestWith(['v4', true, false, 'off', null])]
    #[TestWith(['v4', true, true, 'on', null])]
    public function testPresentation(string $model, bool $blog, bool $comments, string $state, ?string $required): void
    {
        $definitions = $this->definitions();

        if (!isset($definitions['comments'])) {
            self::fail('The starter defines the comments module.');
        }
        $definitions['comments']['available'] = true;
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturnCallback(static fn (string $id): ?bool => ['blog' => $blog, 'comments' => $comments][$id] ?? null);
        $gate = new ModuleGate($definitions, $states, new NullLogger(), $model);
        $rows = $gate->presentation($gate->activeIds());
        // The starter page lists what a visitor can meet: an optional module without a place on the website is left out.
        $listed = array_filter(\App\Core\Shared\Module\ModuleRegistry::all(), static fn (\App\Core\Shared\Module\StarterModule $module): bool => 'optional' !== $module->kind || false !== $module->public);
        self::assertSame(array_keys($listed), array_column($rows, 'id'));
        self::assertNotContains(\App\Core\Shared\Module\ModuleRegistry::CUSTOMER_ACCOUNT, array_column($rows, 'id'));
        self::assertSame(array_filter(['id' => 'comments', 'state' => $state, 'prerequisite' => $required], static fn (?string $value): bool => null !== $value), array_column($rows, null, 'id')['comments']);
    }

    public function testOnlyTheStarterExposesItsPublicInventory(): void
    {
        $repository = self::createStub(SiteRepository::class);
        $repository->method('settings')->willReturn(new Settings('Site', 'en', ['en'], 'UTC'));
        $site = new \App\Core\Site\Application\GetSite($repository);
        $gate = new ModuleGate($this->definitions(), self::createStub(ModuleStates::class), new NullLogger());
        $operation = new \ApiPlatform\Metadata\Get();
        $blog = self::createStub(\App\Core\Site\Application\BlogAddress::class);
        $hidden = new \App\Core\Site\Presentation\Api\SiteProvider($site, $gate, $blog, presentation: false);
        $visible = new \App\Core\Site\Presentation\Api\SiteProvider($site, $gate, $blog, presentation: true);
        self::assertSame(['paths' => [], 'starter' => true], $hidden->provide($operation)->home);
        self::assertSame($gate->presentation($gate->activeIds()), $visible->provide($operation)->home['modules'] ?? null);
    }

    /** @return array<string, ModuleDefinition> */
    private function definitions(): array
    {
        return ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', __FILE__ . '.absent');
    }
}
