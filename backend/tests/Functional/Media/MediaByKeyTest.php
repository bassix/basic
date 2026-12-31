<?php

declare(strict_types=1);

namespace App\Tests\Functional\Media;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/** The public lookup by declared key (R-35-30): released, ready and declared images only, as a positive list. */
#[Group('critical')]
final class MediaByKeyTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;
    private string $id = '';

    protected function tearDown(): void
    {
        $storage = self::getContainer()->getParameter('app.media_dir');
        new Filesystem()->remove([$storage . '/private/' . $this->id, $storage . '/public/' . $this->id]);
        parent::tearDown();
    }

    public function testOnlyADeclaredReleasedKeyIsServedAndNothingPrivateLeaks(): void
    {
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\SettingsSeeder::class)->seed();
        $pipeline = self::getContainer()->get(MediaPipeline::class);
        $this->id = $pipeline->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', 'png', origin: 'project_gallery');
        $pipeline(new \App\Core\Media\Application\ProcessMedia($this->id));
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->key = 'logo';
        $asset->filename = 'PRIVATE-FILENAME-CANARY.png';
        $asset->alt = ['en' => 'A logo', 'de' => 'Ein Logo'];
        $em->flush();
        $guest = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);

        // ready but not released: a declared key answers an empty reference, never an error status (#1170)
        $unreleased = $guest->request('GET', '/api/media/by-key/logo');
        self::assertSame(200, $unreleased->getStatusCode());
        self::assertSame([], $unreleased->toArray()['variants']);
        self::assertSame('', $unreleased->toArray()['alt']);
        self::assertArrayNotHasKey('origin', $unreleased->toArray());
        self::assertStringNotContainsString('CANARY', $unreleased->getContent());

        $editor = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $editor->disableReboot();
        self::signInAs($editor, self::staff(Uuid::v7()->toRfc4122() . '@example.invalid', profiles: [Profile::Editorial]));
        $released = $editor->request('POST', '/api/admin/media/' . $this->id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $em->find(MediaAsset::class, $this->id)?->version, 'released' => true]]);
        self::assertSame(200, $released->getStatusCode(), $released->getContent(false));

        $ref = $guest->request('GET', '/api/media/by-key/logo?locale=de');
        self::assertSame(200, $ref->getStatusCode());
        self::assertSame('no-cache, public', $ref->getHeaders()['cache-control'][0]);
        $etag = $ref->getHeaders()['etag'][0];
        $data = $ref->toArray();
        self::assertStringNotContainsString('project_gallery', $ref->getContent());
        $fields = array_keys($data);
        sort($fields);
        self::assertSame(['alt', 'key', 'variants'], array_values(array_diff($fields, ['@context', '@id', '@type'])));
        self::assertSame('Ein Logo', $data['alt']);
        self::assertSame('image/webp', $data['variants'][0]['mime']);
        self::assertStringStartsWith('/media/' . $this->id . '/', $data['variants'][0]['url']);
        self::assertSame(200, $guest->request('GET', $data['variants'][0]['url'])->getStatusCode());
        self::assertStringNotContainsString('CANARY', $ref->getContent());
        self::assertStringNotContainsString('original', $ref->getContent());

        // an unknown locale falls back to the default language instead of reaching the lookup
        self::assertSame('A logo', $guest->request('GET', '/api/media/by-key/logo?locale=xx')->toArray()['alt']);

        $trash = $editor->request('POST', '/api/admin/media/' . $this->id . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $released->toArray()['version']]])->toArray();
        self::assertSame([], $guest->request('GET', '/api/media/by-key/logo')->toArray()['variants']);
        $restore = $editor->request('POST', '/api/admin/media/' . $this->id . '/restore', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $trash['version']]])->toArray();
        $afterRestore = $guest->request('GET', '/api/media/by-key/logo');
        self::assertSame([], $afterRestore->toArray()['variants']);
        self::assertSame(200, $editor->request('POST', '/api/admin/media/' . $this->id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $restore['version'], 'released' => true]])->getStatusCode());

        // withdrawn again: no longer public
        $withdrawn = $editor->request('POST', '/api/admin/media/' . $this->id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $editor->request('GET', '/api/admin/media/' . $this->id)->toArray()['version'], 'released' => false]]);
        self::assertSame(200, $withdrawn->getStatusCode(), $withdrawn->getContent(false));
        $revalidated = $guest->request('GET', '/api/media/by-key/logo?locale=de', ['headers' => ['If-None-Match' => $etag]]);
        self::assertSame(200, $revalidated->getStatusCode());
        self::assertNotSame($etag, $revalidated->getHeaders()['etag'][0]);
        self::assertSame([], $revalidated->toArray()['variants']);
        self::assertSame('', $revalidated->toArray()['alt']);
        self::assertSame(404, $guest->request('GET', $data['variants'][0]['url'])->getStatusCode());

        // a key that exists in the library but is not declared in a manifest is never served (released again)
        $em->clear();
        $again = $editor->request('POST', '/api/admin/media/' . $this->id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $editor->request('GET', '/api/admin/media/' . $this->id)->toArray()['version'], 'released' => true]]);
        self::assertSame(200, $again->getStatusCode(), $again->getContent(false));
        $asset = $em->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->key = 'undeclared-key';
        $em->flush();
        self::assertSame(404, $guest->request('GET', '/api/media/by-key/undeclared-key')->getStatusCode());
        self::assertSame([], $guest->request('GET', '/api/media/by-key/logo')->toArray()['variants']);
        self::assertSame(404, $guest->request('GET', '/api/media/by-key/..%2Fetc')->getStatusCode());
    }
}
