<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\LegalRevisions;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Domain\NavigationEntry;
use App\Tests\Support\StaffAccounts;
use Symfony\Component\Uid\Uuid;

/** The browser shortcut never grants access, reads private fields or changes the item. */
final class PageEditAccessTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testEveryProbeRejectsVisitorsAndContactStaffBeforeLookingUpAnItem(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $paths = ['/content/' . Uuid::v7(), '/section/' . Uuid::v7(), '/legal/privacy/en'];

        foreach ($paths as $path) {
            self::assertSame(401, $client->request('GET', '/api/admin/page-edit' . $path)->getStatusCode());
        }
        self::signInAs($client, self::staff('edit-contact@example.invalid', profiles: [Profile::Contact]));

        foreach ($paths as $path) {
            $response = $client->request('GET', '/api/admin/page-edit' . $path);
            self::assertSame(403, $response->getStatusCode());
            self::assertSame(['type', 'title', 'status', 'detail'], array_keys($response->toArray(false)));
        }
    }

    public function testAnEditorGetsOnlyAccessMetadataForExistingItemsWithoutMutatingThem(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::signInAs($client, self::staff('edit-editor@example.invalid', profiles: [Profile::Editorial]));
        $content = self::getContainer()->get(PageContent::class);
        $id = $content->save(null, ['kind' => 'page', 'status' => 'draft', 'publishedAt' => null, 'teaserMediaId' => null, 'translations' => [['locale' => 'en', 'title' => 'PRIVATE-EDIT-CANARY', 'slug' => 'edit-canary', 'excerpt' => '', 'bodyMarkdown' => 'PRIVATE-BODY-CANARY', 'seoTitle' => null, 'metaDescription' => null, 'noindex' => false, 'nofollow' => false]]]);
        $before = $content->admin($id);
        $response = $client->request('GET', '/api/admin/page-edit/content/' . $id);
        self::assertSame(200, $response->getStatusCode());
        self::assertSame(['allowed' => true, 'entryId' => null, 'root' => null], $response->toArray());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame($before, $content->admin($id));
        self::assertSame(404, $client->request('GET', '/api/admin/page-edit/content/' . Uuid::v7())->getStatusCode());

        $legal = self::getContainer()->get(LegalRevisions::class);
        $history = $legal->history('privacy', 'en');
        $response = $client->request('GET', '/api/admin/page-edit/legal/privacy/en');
        self::assertSame(200, $response->getStatusCode());
        self::assertSame(['allowed' => true, 'entryId' => null, 'root' => null], $response->toArray());
        self::assertSame($history, $legal->history('privacy', 'en'));
        self::assertSame(404, $client->request('GET', '/api/admin/page-edit/legal/unknown/en')->getStatusCode());
    }

    public function testSectionMetadataRequiresNavigationPermissionAndDoesNotMutateTheTree(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $entryId = Uuid::v7()->toRfc4122();
        $trees = self::getContainer()->get(Trees::class);
        $entries = self::getContainer()->get(NavigationStore::class);
        $trees->insertChild('nav:main', $entryId);
        $entries->save(new NavigationEntry($entryId, ['en' => 'Group canary'], 'group', ''));
        $before = $entries->entries('nav:main');
        $treeBefore = $trees->nodes('nav:main');
        $missingId = Uuid::v7()->toRfc4122();
        self::signInAs($client, self::staff('section-editor@example.invalid', profiles: [Profile::Editorial]));

        foreach ([$entryId, $missingId] as $id) {
            $response = $client->request('GET', '/api/admin/page-edit/section/' . $id);
            self::assertSame(403, $response->getStatusCode());
            self::assertSame(['type', 'title', 'status', 'detail'], array_keys($response->toArray(false)));
        }

        // Structure editing requires navigation.write, which the Editorial profile does not carry.
        self::signInAs($client, self::staff('section-admin@example.invalid', profiles: [Profile::Admin]));
        $response = $client->request('GET', '/api/admin/page-edit/section/' . $entryId);
        self::assertSame(200, $response->getStatusCode());
        self::assertSame(['allowed' => true, 'entryId' => $entryId, 'root' => 'nav:main'], $response->toArray());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertEquals($before, $entries->entries('nav:main'));
        self::assertEquals($treeBefore, $trees->nodes('nav:main'));
        self::assertSame(404, $client->request('GET', '/api/admin/page-edit/section/' . $missingId)->getStatusCode());
    }
}
