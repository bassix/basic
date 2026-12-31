<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\ModulePermissionCatalog;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Yaml\Yaml;

#[Group('critical')]
final class CustomerProfilesTest extends TestCase
{
    public function testTheCustomerGrantDependsOnAvailabilityAndActivationWithoutChangingStaffGrants(): void
    {
        $core = new CorePermissionCatalog();
        self::assertSame([
            'account.access', 'account.close', 'account.export', 'me.email', 'me.password', 'me.read', 'me.update',
        ], $core->actionsFor(Profile::Customer));
        $definitions = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', __FILE__ . '.absent');
        self::assertTrue($definitions['customers']['available']);
        self::assertFalse($definitions['customers']['default']);
        $comments = $definitions['comments'];
        self::assertArrayHasKey('comments', $definitions);
        $definitions['comments'] = array_replace($comments, ['available' => true, 'default' => true]);
        $customers = $definitions['customers'];

        foreach ([false, true] as $available) {
            foreach ([false, true] as $active) {
                $definitions['customers'] = array_replace($customers, ['available' => $available]);
                $states = self::createStub(ModuleStates::class);
                $states->method('active')->willReturnCallback(static fn (string $id): ?bool => 'customers' === $id ? $active : null);
                $catalog = new ModulePermissionCatalog($core, new ModuleGate($definitions, $states, new NullLogger()));
                self::assertSame($core->actionsFor(Profile::Customer), $catalog->actionsFor('ROLE_CUSTOMER'));

                foreach ([Profile::Admin, Profile::Editorial, Profile::Contact] as $staff) {
                    $staffActions = $core->actionsFor($staff);

                    if (!$available || !$active) {
                        $staffActions = array_values(array_diff($staffActions, ['customers.write', 'customers.invite']));
                    }
                    self::assertSame($staffActions, $catalog->actionsFor($staff));
                    $mixed = array_values(array_unique([...$staffActions, ...$core->actionsFor(Profile::Customer)]));
                    sort($mixed);
                    self::assertSame($mixed, $catalog->actionsFor($staff, 'ROLE_CUSTOMER'));
                }
            }
        }
    }

    public function testStarterAvailabilityIsValidatedAndTheProjectOverrideStillWins(): void
    {
        $manifest = Yaml::parseFile(\dirname(__DIR__, 3) . '/config/modules.yaml', Yaml::PARSE_CONSTANT);
        self::assertIsArray($manifest);
        self::assertIsArray($manifest['modules']);
        self::assertIsArray($manifest['modules']['customers']);
        $file = tempnam(sys_get_temp_dir(), 'customer-modules-');
        self::assertIsString($file);

        try {
            file_put_contents($file, 'modules: { customers: { available: true, default: true } }');
            $definitions = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', $file);
            self::assertTrue($definitions['customers']['available']);
            self::assertTrue($definitions['customers']['default']);

            foreach (['false', 1] as $invalid) {
                $manifest['modules']['customers']['available'] = $invalid;
                file_put_contents($file, Yaml::dump($manifest));

                try {
                    ModuleManifest::load($file, __FILE__ . '.absent');
                    self::fail('Invalid starter availability was accepted.');
                } catch (\InvalidArgumentException $refusal) {
                    self::assertSame('Invalid module manifest entry.', $refusal->getMessage());
                }
            }
        } finally {
            unlink($file);
        }
    }
}
