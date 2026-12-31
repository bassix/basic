<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StarterModules;
use PHPUnit\Framework\Attributes\TestWith;

final class SitePayloadTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    // SHA-256 of the raw JSON responses before the module definitions supplied the public list.
    #[TestWith([false, '2328a4a4da122024eb2a7f559a2b269af439f3b467b0c1dc77c24ff7a44c13b1'])]
    #[TestWith([true, '6dc0a2acf081d097dc426219a96e70ff4a95322e316a0216da06ca261c70fddd'])]
    public function testSiteResponseBytes(bool $disableOptionalModules, string $expected): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();

        if ($disableOptionalModules) {
            $states = self::getContainer()->get(ModuleStates::class);

            foreach (StarterModules::effective() as $id => $module) {
                if (!$module['core']) {
                    $states->save($id, false);
                }
            }
        }

        $response = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']]);
        self::assertResponseStatusCodeSame(200);
        // The address of the Blog came later (#2710); without that one field the bytes are still the same.
        $body = str_replace(',"paths":[]},"home":', '},"home":', $response->getContent(), $added);
        self::assertSame(1, $added);
        self::assertSame($expected, hash('sha256', $body));
    }
}
