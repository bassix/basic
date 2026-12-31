<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleCollection;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ModuleRegistryTest extends TestCase
{
    public function testTaggedModulesMatchTheOriginalRegistry(): void
    {
        // Original screen order, independent of service discovery and the settings API order.
        $collected = ModuleRegistry::all();
        self::assertSame([
            ['website', 'platform', 0, PHP_INT_MAX],
            ['admin', 'platform', 1, PHP_INT_MAX],
            ['email', 'platform', 2, PHP_INT_MAX],
            ['customers', 'optional', 3, 4],
            ['contact', 'optional', 4, 1],
            ['pages', 'platform', 5, PHP_INT_MAX],
            ['blog', 'optional', 6, 3],
            ['comments', 'optional', 7, 2],
            ['media', 'platform', 8, PHP_INT_MAX],
            ['newsletter', 'optional', 9, PHP_INT_MAX],
            ['statistics', 'optional', 10, 5],
            ['customer_account', 'optional', 11, PHP_INT_MAX],
        ], array_map(static fn (StarterModule $module): array => [
            $module->id, $module->kind, $module->position, $module->settingsPosition,
        ], array_values($collected)));
        self::assertSame(array_column($collected, 'id'), array_keys($collected));
    }

    public function testStarterPrefixesCoverAllGrantsAndWithdrawnActions(): void
    {
        foreach (ModuleRegistry::all() as $module) {
            self::assertNotEmpty($module->actionPrefixes, $module->id);

            foreach (array_merge(...$module->actions, ...array_values($module->grants)) as $action) {
                self::assertTrue($module->ownsAction($action), $action);
            }
        }
    }

    public function testDuplicateModuleIdsCannotOverwriteAnExistingDefinition(): void
    {
        $provider = self::createStub(ModuleProvider::class);
        $provider->method('module')->willReturn(ModuleRegistry::all()[ModuleRegistry::CONTACT]);

        $this->expectException(\LogicException::class);
        new ModuleCollection([$provider, $provider])->all();
    }

    public function testSettingsPermissionsAndWriteProtectionFollowTheModuleDefinitions(): void
    {
        $routes = new \App\Core\Shared\Presentation\Api\ModuleSettingsRoutesLoader()->load('module_settings');
        $areas = ['contact' => 'content', 'comments' => 'content', 'blog' => 'content', 'customers' => 'identity', 'statistics' => 'security'];

        self::assertSame(array_keys($areas), array_keys(ModuleRegistry::settings()));

        foreach (ModuleRegistry::all() as $id => $module) {
            if (!isset($areas[$id])) {
                self::assertNull($module->settingsRead);
                self::assertNull($module->settingsWrite);

                continue;
            }
            $area = $areas[$id];
            self::assertSame("settings.$area.read", $module->settingsRead);
            self::assertSame("settings.$area.write", $module->settingsWrite);

            foreach (['read' => 'GET', 'write' => 'PUT'] as $operation => $method) {
                $route = $routes->get("module_{$area}_{$operation}");
                self::assertNotNull($route);
                self::assertSame([$method], $route->getMethods());
                self::assertContains($id, explode('|', (string) $route->getRequirement('id')));
                self::assertSame("settings.$area.$operation", $route->getDefault('_action'));
                self::assertSame('PUT' === $method ? true : null, $route->getDefault('_fresh_password'));
            }
        }
    }

    public function testAccountEntriesRequireBothAnActiveModuleAndItsPermission(): void
    {
        $module = static fn (string $id, int $position): StarterModule => new StarterModule(
            $id,
            'optional',
            [],
            [],
            [],
            accountEntry: [
                'id'   => $id, 'position' => $position, 'label' => $id . '.title',
                'page' => 'account/' . $id, 'permission' => $id . '.read',
            ],
        );
        $modules = ['later' => $module('later', 20), 'first' => $module('first', 10),
            'off'           => $module('off', 1), 'restricted' => $module('restricted', 2)];
        $entries = ModuleRegistry::accountEntries($modules, ['later', 'first', 'restricted'], ['off.read', 'first.read', 'later.read']);
        self::assertSame(['first', 'later'], array_column($entries, 'id'));
    }

    public function testTheStarterFileCoversEachRegisteredModuleInScreenOrder(): void
    {
        $modules = ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', '');
        self::assertSame(array_keys(ModuleRegistry::all()), array_keys($modules));
    }

    public function testOutboxFiltersAndRetentionMatchTheOriginalCatalogues(): void
    {
        $filters = json_decode((string) file_get_contents(__DIR__ . '/../../Fixtures/mail-kinds.json'), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame($filters, BusinessMailKinds::filters());
        self::assertSame([
            'contact-operator', 'contact-confirmation', 'contact-reply',
            'mail-account-test', 'comment-notification', 'system-notice',
        ], array_values(array_filter(BusinessMailKinds::filters(), BusinessMailKinds::retainsContent(...))));
        self::assertFalse(BusinessMailKinds::retainsContent('unknown'));
    }

    public function testFirstPartyDisclosureAndSettingsOwnersMatchTheOriginalCatalogues(): void
    {
        $privacy = [];
        $settings = [];

        foreach (ModuleRegistry::all() as $id => $module) {
            if (null !== $module->privacy) {
                $privacy[$id] = $module->privacy;
            }

            if ([] !== $module->settings) {
                $settings[] = $id;
            }
        }
        self::assertSame([
            'customers'        => Disclosure::Section,
            'contact'          => Disclosure::Policy,
            'comments'         => Disclosure::Section,
            'newsletter'       => Disclosure::Section,
            'statistics'       => Disclosure::Usage,
            'customer_account' => Disclosure::Section,
        ], $privacy);
        self::assertSame(['customers', 'contact', 'blog', 'comments', 'statistics'], $settings);
    }
}
