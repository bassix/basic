<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Fixtures\DemoRoutePreference;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\V4SetRecords;
use App\Tests\Support\SetLegacySafetyContract;
use App\Tests\Support\SetLoadKernel;
use App\Tests\Support\SetMediaPreflightContract;
use App\Tests\Support\SetOperatorContract;
use App\Tests\Support\SetRecoveryContract;
use App\Tests\Support\SetStagingContract;
use App\Tests\Support\SetTermLockContract;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/** Whole-store snapshots must not race with another worker's media import or cleanup. */
#[Group('critical')]
#[Group('serial')]
final class SetOperatorTest extends KernelTestCase
{
    use SetOperatorContract;
    use SetMediaPreflightContract;
    use SetRecoveryContract;
    use SetStagingContract;
    use SetLegacySafetyContract;
    use SetTermLockContract;

    public function testPageTargetWithoutPlacementRefusesBeforeAnyWrite(): void
    {
        $this->gallery();
        $path = $this->directory . '/mini/set.json';
        $data = json_decode((string) file_get_contents($path), true, 32, \JSON_THROW_ON_ERROR);
        $data['header'] = [];
        file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
        file_put_contents(
            $this->directory . '/mini/content/about.blocks.json',
            '[{"type":"x-pagelink","shared":{"target":"{{page:about}}"},"translations":{"en":{"heading":"Here"}}}]',
        );
        $this->assertUnchangedRefusal('may only use {{page:');
    }

    public function testRoutePreferenceNeverOverridesForeignOrCrossSetClaims(): void
    {
        $this->manifest();
        $set = DemoSet::read($this->directory, 'mini');
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['receipt'] = 'project-another-set';
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $other = DemoSet::read($this->directory, 'mini');
        $target = Uuid::v7()->toRfc4122();
        $obsolete = Uuid::v7()->toRfc4122();
        $db = self::getContainer()->get(Connection::class);
        $preferred = new V4SetRecords($db, 'rc');
        $retiring = new V4SetRecords($db, 'rr');
        $preference = new DemoRoutePreference($db);
        $preferred->saveIds($set, [$target]);
        self::assertNull($preference->winner($target, $obsolete));
        $retiring->saveIds($other, [$obsolete]);
        self::assertNull($preference->winner($target, $obsolete));
        $retiring->saveIds($set, [$obsolete]);
        self::assertSame($target, $preference->winner($target, $obsolete));
        self::assertSame($target, $preference->winner($obsolete, $target));
        $preferred->saveIds($set, [$target, $obsolete]);
        $retiring->saveIds($set, []);
        self::assertNull($preference->winner($target, $obsolete));
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new SetLoadKernel('test', true, 'v3');
    }
}
