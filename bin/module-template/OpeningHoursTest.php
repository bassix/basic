<?php

declare(strict_types=1);

namespace App\Tests\Project\OpeningHours;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\StaffAccounts;

/** The module's own behaviour; that "off" is total is the starter's ModuleOffContractTest over this manifest. */
final class OpeningHoursTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testGeneratedSettingsAndVisitorAvailabilityFollowTheSwitch(): void
    {
        $client = $this->client(Profile::Admin);
        $states = self::getContainer()->get(ModuleStates::class);
        $settings = '/api/admin/project/openinghours/settings';
        $visitor = '/api/project/openinghours';
        $options = ['headers' => ['Origin' => 'http://localhost'], 'json' => ['open' => true]];
        $states->save('project_openinghours', true);
        self::assertSame(['open' => false], $client->request('GET', $settings)->toArray());
        self::assertSame(['available' => false], $client->request('GET', $visitor)->toArray());
        self::assertSame(422, $client->request('PUT', $settings, ['json' => ['open' => 1]] + $options)->getStatusCode());
        self::assertSame(['open' => true], $client->request('PUT', $settings, $options)->toArray());
        self::assertSame(['available' => true], $client->request('GET', $visitor)->toArray());
        $states->save('project_openinghours', false);
        self::assertSame(404, $client->request('GET', $visitor)->getStatusCode());
        self::assertSame(404, $client->request('GET', $settings)->getStatusCode());
        self::assertSame(404, $client->request('PUT', $settings, $options)->getStatusCode());
        $states->save('project_openinghours', true);
        self::assertSame(['open' => true], $client->request('GET', $settings)->toArray());
    }

    public function testVisitorSeesOnlyAvailabilityAndEditorialCannotWrite(): void
    {
        $client = $this->client(null);
        self::getContainer()->get(ModuleStates::class)->save('project_openinghours', true);
        self::assertSame(['available' => false], $client->request('GET', '/api/project/openinghours')->toArray());
        self::signInAs($client, self::staff('hours@example.org', profiles: [Profile::Editorial]));
        self::assertSame(403, $client->request('PUT', '/api/admin/project/openinghours/settings', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['open' => true],
        ])->getStatusCode());
    }

    private function client(?Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('openinghours-', true) . '@example.org', profiles: [$profile]));
        }

        return $client;
    }
}
