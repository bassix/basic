<?php

declare(strict_types=1);

namespace App\Tests\Functional\Media;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Domain\MediaAsset;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;

/** The dashboard summaries expose aggregates and newest items: 401 anonymous, 403 without the action, and neither carries data (R-95-35a). */
#[Group('critical')]
final class SummaryAuthorizationTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAuthorizedStorageTotalsRetainTrashAndRestoreUntilPermanentDeletion(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::signInAs($client, self::staff('storage-trash@example.org'));
        $before = $client->request('GET', '/api/admin/media-summary')->toArray();
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'storage-trash'));
        $asset->originalBytes = 1234;
        $asset->markReady();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();
        $path = '/api/admin/media/' . $asset->id;
        $headers = ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'];
        $version = $asset->version;

        foreach (['trash', 'restore', 'trash'] as $action) {
            $response = $client->request('POST', $path . '/' . $action, ['headers' => $headers, 'json' => ['version' => $version]]);
            self::assertSame(200, $response->getStatusCode());
            $version = $response->toArray()['version'];
            $summary = $client->request('GET', '/api/admin/media-summary')->toArray();
            self::assertSame($before['count'] + 1, $summary['count']);
            self::assertSame($before['bytes'] + 1234, $summary['bytes']);
        }
        self::assertSame(204, $client->request('DELETE', $path . '?version=' . $version, ['headers' => $headers])->getStatusCode());
        $after = $client->request('GET', '/api/admin/media-summary')->toArray();
        self::assertSame([$before['count'], $before['bytes']], [$after['count'], $after['bytes']]);
    }

    public function testSummariesAnswer401And403WithoutAnyDataOrAssetDetail(): void
    {
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'summary-canary'));
        $asset->filename = 'SUMMARY-FILENAME-CANARY.png';
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();

        foreach (['/api/admin/media-summary' => ['count', 'bytes', 'notReleased'], '/api/admin/content-summary' => ['pages', 'posts', 'truncated']] as $url => $keys) {
            foreach ([[Profile::Contact, 403], [null, 401]] as [$profile, $status]) {
                $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
                $client->disableReboot();

                if ($profile instanceof Profile) {
                    self::signInAs($client, self::staff(uniqid('summary-', true) . '@example.org', profiles: [$profile]));
                }
                $response = $client->request('GET', $url);
                $body = $response->getContent(false);
                self::assertSame($status, $response->getStatusCode(), $url);
                self::assertStringNotContainsString('SUMMARY-FILENAME-CANARY', $body, $url);
                self::assertStringNotContainsString('recent', $body, $url);
                self::assertSame([], array_intersect($keys, array_keys($response->toArray(false))), $url);
            }
        }
    }
}
