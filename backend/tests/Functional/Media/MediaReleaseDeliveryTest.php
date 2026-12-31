<?php

declare(strict_types=1);

namespace App\Tests\Functional\Media;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Application\MediaDelivery;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class MediaReleaseDeliveryTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;
    private string $id = '';
    private string $storage = '';
    private string $public = '';

    /** The name the library shows for the image before a release, and sends with it. */
    private string $shown = 'private-alt-canary';

    /** The address of the releases before #2596, without a name; it redirects to `$public` while the image is released. */
    private string $unnamed = '';
    private string $private = '';
    private string $previewBytes = '';
    private string $originalBytes = '';

    protected function setUp(): void
    {
        $this->id = Uuid::v7()->toRfc4122();
        $this->storage = self::getContainer()->getParameter('app.media_dir');
        $original = $this->storage . '/private/' . $this->id . '/original.png';
        new Filesystem()->mkdir(dirname($original));
        $image = imagecreatetruecolor(8, 8);
        self::assertNotFalse($image);
        imagepng($image, $original);
        file_put_contents($original, 'PRIVATE-ORIGINAL-CANARY', FILE_APPEND);
        $this->originalBytes = (string) file_get_contents($original);
        $hash = hash('sha256', $this->originalBytes);
        $directory = $this->storage . '/public/' . $this->id . '/v1-' . $hash;
        new Filesystem()->mkdir($directory);
        imagewebp($image, $directory . '/8.webp');
        $this->previewBytes = (string) file_get_contents($directory . '/8.webp');
        $asset = new MediaAsset($this->id, $hash);
        $asset->filename = 'PRIVATE-FILENAME-CANARY.png';
        $asset->alt = ['en' => 'PRIVATE-ALT-CANARY'];
        $asset->addVariant(8, 8, strlen($this->previewBytes));
        $asset->markReady();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();
        // The library proposes the alt text as the name, because nobody wrote a title, and its release sends it.
        $this->public = '/media/' . $this->id . '/v1-' . $hash . '/private-alt-canary-8.webp';
        $this->unnamed = '/media/' . $this->id . '/v1-' . $hash . '/8.webp';
        $this->private = '/api/admin/media/' . $this->id . '/preview/v1-' . $hash . '/8.webp';
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove([$this->storage . '/private/' . $this->id, $this->storage . '/public/' . $this->id]);
        parent::tearDown();
    }

    public function testProtectedDefaultPrecedesEveryByteAndValidatorAndOriginalIsPrivate(): void
    {
        foreach ([null, Profile::Contact, Profile::Editorial, Profile::Admin] as $profile) {
            $client = $this->client($profile);

            foreach (['GET', 'HEAD'] as $method) {
                foreach ([$this->public, $this->unnamed] as $address) {
                    $denied = $client->request($method, $address, ['headers' => ['Range' => 'bytes=0-3', 'If-None-Match' => '*', 'If-Modified-Since' => 'Sun, 08 Nov 2099 00:00:00 GMT']]);
                    self::assertSame(404, $denied->getStatusCode());
                    self::assertSame('', $denied->getContent(false));
                    self::assertStringContainsString('no-store', $denied->getHeaders(false)['cache-control'][0]);
                    self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
                    self::assertArrayNotHasKey('content-range', $denied->getHeaders(false));
                    self::assertArrayNotHasKey('location', $denied->getHeaders(false));
                }

                foreach ([$this->private, '/api/admin/media/' . $this->id . '/original'] as $url) {
                    $response = $client->request($method, $url, ['headers' => ['Range' => 'bytes=0-3', 'If-None-Match' => '*']]);
                    $allowed = in_array($profile, [Profile::Editorial, Profile::Admin], true);
                    self::assertSame($allowed ? ('GET' === $method ? 206 : 200) : (null === $profile ? 401 : 403), $response->getStatusCode());
                    self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);

                    if ($allowed) {
                        self::assertSame('HEAD' === $method ? '' : substr(str_ends_with($url, '/original') ? $this->originalBytes : $this->previewBytes, 0, 4), $client->getKernelBrowser()->getInternalResponse()->getContent());
                    } else {
                        self::assertArrayNotHasKey('content-range', $response->getHeaders(false));
                        self::assertStringNotContainsString('CANARY', $response->getContent(false));
                    }
                }
            }
        }
        self::assertNull(self::getContainer()->get(MediaReferences::class)->publicImage($this->id, 'en'));
    }

    public function testNewUploadV2UsesTheSameAuthorizationReleaseAndCacheBoundaries(): void
    {
        new Filesystem()->remove([$this->storage . '/private/' . $this->id, $this->storage . '/public/' . $this->id]);
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\SettingsSeeder::class)->seed();
        $pipeline = self::getContainer()->get(\App\Core\Media\Infrastructure\MediaPipeline::class);
        $input = dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png';
        $hash = hash_file('sha256', $input);
        $this->id = $pipeline->import($input, 'png');
        $pipeline(new \App\Core\Media\Application\ProcessMedia($this->id));
        $this->public = '/media/' . $this->id . '/v2-' . $hash . '/a-harbour-at-dusk-8.webp';
        $this->shown = 'a-harbour-at-dusk';
        $this->unnamed = '/media/' . $this->id . '/v2-' . $hash . '/8.webp';
        $this->private = '/api/admin/media/' . $this->id . '/preview/v2-' . $hash . '/8.webp';
        $original = $this->storage . '/private/' . $this->id . '/original.png';
        self::assertSame($hash, hash_file('sha256', $original));
        $client = $this->client(Profile::Editorial);
        $item = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertSame($this->private, $item['variants'][0]['url']);
        self::assertSame(200, $client->request('HEAD', $this->private)->getStatusCode());
        self::assertSame(404, $client->request('GET', $this->public)->getStatusCode());
        // The upload writes no alt text and a release makes none up from the file name (#2598): it is refused, and
        // the image stays as it was until an editor has described it.
        self::assertSame([], $item['alt']);
        $refused = $client->request('POST', '/api/admin/media/' . $this->id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1, 'released' => true]]);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame([['field' => 'alt', 'code' => 'alt_missing']], $refused->toArray(false)['violations'] ?? null);
        $unchanged = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertSame([1, 'protected', [], null], [$unchanged['version'], $unchanged['releaseState'], $unchanged['alt'], $unchanged['publicUrl']]);
        self::assertSame(404, $client->request('GET', $this->unnamed)->getStatusCode());
        self::assertSame(200, $this->rename($client, ['version' => 1, 'alt' => ['en' => 'A harbour at dusk']])->getStatusCode());
        $this->release($client, 2, true);
        self::assertSame(200, $client->request('HEAD', $this->public)->getStatusCode());
        $public = $client->request('GET', $this->public);
        self::assertSame(200, $public->getStatusCode());
        $etag = $public->getHeaders()['etag'][0];
        self::assertSame(304, $client->request('GET', $this->public, ['headers' => ['If-None-Match' => $etag]])->getStatusCode());
        self::assertSame(206, $client->request('GET', $this->public, ['headers' => ['Range' => 'bytes=0-3', 'If-Range' => $etag]])->getStatusCode());

        // An older encoding of the released file moves to the released one (#2598); an encoding that does not exist is unknown.
        $older = $client->request('GET', str_replace('v2-', 'v1-', $this->public));
        self::assertSame([301, [$this->public]], [$older->getStatusCode(), $older->getHeaders(false)['location']]);
        self::assertSame(404, $client->request('GET', str_replace('v2-', 'v3-', $this->public))->getStatusCode());
        $guest = $this->client(null);
        self::assertSame(200, $guest->request('GET', $this->public)->getStatusCode());

        foreach ([$this->private, '/api/admin/media/' . $this->id . '/original'] as $url) {
            self::assertSame(401, $guest->request('HEAD', $url)->getStatusCode());
            self::assertSame(401, $guest->request('GET', $url, ['headers' => ['Range' => 'bytes=0-3']])->getStatusCode());
        }
        $denied = $this->client(Profile::Contact);
        self::assertSame(403, $denied->request('HEAD', $this->private)->getStatusCode());
        self::assertSame(403, $denied->request('GET', $this->private, ['headers' => ['Range' => 'bytes=0-3']])->getStatusCode());
        $client = $this->client(Profile::Editorial);
        $this->release($client, 3, false);

        foreach (['GET', 'HEAD'] as $method) {
            $denied = $client->request($method, $this->public, ['headers' => ['Range' => 'bytes=0-3', 'If-None-Match' => $etag]]);
            self::assertSame(404, $denied->getStatusCode());
            self::assertStringContainsString('no-store', $denied->getHeaders(false)['cache-control'][0]);
        }
        // Withdrawn means gone at every address: the older encoding no longer leads anywhere either.
        self::assertSame(404, $guest->request('GET', str_replace('v2-', 'v1-', $this->public))->getStatusCode());
        self::assertSame($hash, hash_file('sha256', $original));
    }

    public function testRegenerationKeepsTheOldApprovedBytesUntilExplicitReplacementAndRevokeDeniesBothProfiles(): void
    {
        $client = $this->client(Profile::Editorial);
        $this->release($client, 1, true);
        $old = $client->request('GET', $this->public);
        $etag = $old->getHeaders()['etag'][0];
        $queued = $client->request('POST', '/api/admin/media/' . $this->id . '/regenerate', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 2]]);
        self::assertSame(202, $queued->getStatusCode());
        self::assertStringContainsString('no-store', $queued->getHeaders()['cache-control'][0]);
        self::assertSame('ready', $queued->toArray()['status']);
        self::assertSame('queued', $queued->toArray()['regeneration']['status']);
        self::assertSame(200, $client->request('GET', $this->private)->getStatusCode());
        self::assertSame(304, $client->request('GET', $this->public, ['headers' => ['If-None-Match' => $etag]])->getStatusCode());
        $asset = self::getContainer()->get(EntityManagerInterface::class)->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertNotNull($asset->regeneration);
        self::getContainer()->get(MediaRegenerator::class)(new RegenerateImage($this->id, $asset->regeneration['generation']));
        $ready = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertSame('succeeded', $ready['regeneration']['status']);
        self::assertFalse($ready['releaseCurrent']);
        $newPrivate = $ready['variants'][0]['url'];
        $newPublic = str_replace('v1-', 'v2-', $this->public);
        self::assertSame(200, $client->request('GET', $newPrivate)->getStatusCode());
        self::assertSame(404, $client->request('GET', $newPublic)->getStatusCode());
        self::assertSame(404, $client->request('GET', $this->private)->getStatusCode());
        $client->request('GET', $this->public);
        self::assertSame($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame(304, $client->request('GET', $this->public, ['headers' => ['If-None-Match' => $etag]])->getStatusCode());
        $publicReference = self::getContainer()->get(MediaReferences::class)->publicImage($this->id, 'en');
        self::assertNotNull($publicReference);
        self::assertSame($this->public, $publicReference['variants'][0]['url']);
        self::assertSame($this->originalBytes, file_get_contents($this->storage . '/private/' . $this->id . '/original.png'));
        $released = $this->release($client, $ready['version'], true);
        self::assertTrue($released['releaseCurrent']);
        self::assertSame(200, $client->request('GET', $newPublic)->getStatusCode());
        // The address that served the picture until now moves to the released previews (#2598), for a visitor too,
        // with and without the name, and never into a cache that would keep the answer after a withdrawal. A width the
        // new previews do not have moves to the next larger one, else to the largest.
        $guest = $this->client(null);

        foreach ([$this->public, $this->unnamed, str_replace('-8.webp', '-4.webp', $this->public), str_replace('/8.webp', '/9999.webp', $this->unnamed)] as $former) {
            foreach (['GET', 'HEAD'] as $method) {
                $moved = $guest->request($method, $former);
                self::assertSame([301, [$newPublic], ['must-revalidate, no-cache, public'], ''], [$moved->getStatusCode(), $moved->getHeaders(false)['location'] ?? null, $moved->getHeaders(false)['cache-control'] ?? null, $moved->getContent(false)], $method . ' ' . $former);
            }
        }
        // The same address with the hash of another file stays unknown.
        self::assertSame(404, $guest->request('GET', (string) preg_replace('/v1-[a-f0-9]{64}/', 'v1-' . str_repeat('0', 64), $this->public))->getStatusCode());
        $client = $this->client(Profile::Editorial);
        $publicReference = self::getContainer()->get(MediaReferences::class)->publicImage($this->id, 'en');
        self::assertNotNull($publicReference);
        self::assertSame($newPublic, $publicReference['variants'][0]['url']);
        $this->release($client, $released['version'], false);

        foreach ([$this->public, $newPublic] as $url) {
            foreach (['GET', 'HEAD'] as $method) {
                foreach ([[], ['If-None-Match' => $etag], ['Range' => 'bytes=0-3'], ['Range' => 'bytes=0-3', 'If-Range' => $etag], ['If-Modified-Since' => 'Sun, 08 Nov 2099 00:00:00 GMT']] as $headers) {
                    $denied = $client->request($method, $url, ['headers' => $headers]);
                    self::assertSame(404, $denied->getStatusCode());
                    self::assertSame('', $denied->getContent(false));
                    self::assertStringContainsString('no-store', $denied->getHeaders(false)['cache-control'][0]);
                    self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
                    self::assertArrayNotHasKey('content-range', $denied->getHeaders(false));
                }
            }
        }
        $private = $client->request('GET', $newPrivate);
        self::assertSame(200, $private->getStatusCode());
        self::assertStringContainsString('no-store', $private->getHeaders(false)['cache-control'][0]);
        self::assertSame(401, $this->client(null)->request('GET', $newPrivate)->getStatusCode());
        self::assertSame(403, $this->client(Profile::Contact)->request('GET', $newPrivate)->getStatusCode());
    }

    public function testFailedAssetRegenerationRequiresMediaRightAndQueuesRetainedOriginal(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->markFailed('conversion_failed');
        $em->flush();
        new Filesystem()->remove($this->storage . '/public/' . $this->id);
        $url = '/api/admin/media/' . $this->id;
        $input = ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]];
        self::assertSame(403, $this->client(Profile::Contact)->request('POST', $url . '/regenerate', $input)->getStatusCode());
        $client = $this->client(Profile::Editorial);
        $before = $client->request('GET', $url)->toArray();
        self::assertSame('failed', $before['status']);
        self::assertSame([], $before['variants']);
        self::assertNull($before['regeneration']);
        self::assertSame(1, $before['version']);
        $response = $client->request('POST', $url . '/regenerate', $input);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame('failed', $response->toArray()['status']);
        self::assertSame('queued', $response->toArray()['regeneration']['status']);
        $asset = self::getContainer()->get(EntityManagerInterface::class)->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertNotNull($asset->regeneration);
        self::assertSame('queued', $asset->regeneration['status']);
        self::assertSame(2, $asset->version);
        self::getContainer()->get(MediaRegenerator::class)(new RegenerateImage($this->id, $asset->regeneration['generation']));
        $ready = $client->request('GET', $url)->toArray();
        self::assertSame('ready', $ready['status']);
        self::assertSame('succeeded', $ready['regeneration']['status']);
        self::assertNotEmpty($ready['variants']);
        self::assertArrayNotHasKey('error', $ready);
        self::assertSame($this->originalBytes, file_get_contents($this->storage . '/private/' . $this->id . '/original.png'));
    }

    public function testRegenerationRequestHasStrictInputPermissionOriginAndMissingOriginalFeedback(): void
    {
        $url = '/api/admin/media/' . $this->id . '/regenerate';

        foreach ([null, Profile::Contact] as $profile) {
            self::assertSame($profile instanceof Profile ? 403 : 401, $this->client($profile)->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]])->getStatusCode());
        }
        $client = $this->client(Profile::Editorial);
        self::assertSame(403, $client->request('POST', $url, ['headers' => ['Origin' => 'https://foreign.invalid'], 'json' => ['version' => 1]])->getStatusCode());

        foreach ([new \stdClass(), ['version' => null], ['version' => '1'], ['version' => 1.5], ['version' => new \stdClass()], ['version' => 0], ['version' => 1, 'released' => true], ['version' => 1, 'variants' => []]] as $input) {
            self::assertSame(422, $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $input])->getStatusCode());
            self::assertSame(1, $client->request('GET', '/api/admin/media/' . $this->id)->toArray()['version']);
        }
        self::assertSame(400, $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => []])->getStatusCode());
        unlink($this->storage . '/private/' . $this->id . '/original.png');
        self::assertSame(202, $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]])->getStatusCode());
        self::assertSame(409, $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]])->getStatusCode());
        $asset = self::getContainer()->get(EntityManagerInterface::class)->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertNotNull($asset->regeneration);
        self::getContainer()->get(MediaRegenerator::class)(new RegenerateImage($this->id, $asset->regeneration['generation']));
        $failed = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertSame('ready', $failed['status']);
        self::assertSame(['status' => 'failed', 'attempts' => 1, 'error' => 'original_missing', 'retryAt' => self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->getTimestamp() + 300], $failed['regeneration']);
        self::assertSame(200, $client->request('GET', $this->private)->getStatusCode());
        self::assertSame($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
    }

    public function testExplicitReleaseRangeConditionalRevokeAndStaleReplay(): void
    {
        $client = $this->client(Profile::Editorial);
        $before = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertSame('protected', $before['releaseState']);
        self::assertNull($before['publicUrl']);
        self::assertSame($this->private, $before['variants'][0]['url']);
        $released = $this->release($client, 1, true);
        self::assertSame('public', $released['releaseState']);
        self::assertSame($this->public, $released['publicUrl']);
        self::assertSame(2, $released['version']);
        $get = $client->request('GET', $this->public, ['headers' => ['X-Sendfile-Type' => 'X-Accel-Redirect', 'X-Accel-Mapping' => '/=/leak/']]);
        self::assertSame(200, $get->getStatusCode());
        self::assertTrue(hash_equals($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent()));
        self::assertStringContainsString('must-revalidate', $get->getHeaders()['cache-control'][0]);
        self::assertStringNotContainsString('immutable', $get->getHeaders()['cache-control'][0]);
        self::assertArrayNotHasKey('x-accel-redirect', $get->getHeaders());
        $etag = $get->getHeaders()['etag'][0];
        self::assertSame(304, $client->request('GET', $this->public, ['headers' => ['If-None-Match' => $etag]])->getStatusCode());
        $partial = $client->request('GET', $this->public, ['headers' => ['Range' => 'bytes=2-9', 'If-Range' => $etag]]);
        self::assertSame(206, $partial->getStatusCode());
        self::assertSame(substr($this->previewBytes, 2, 8), $client->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame('bytes 2-9/' . strlen($this->previewBytes), $partial->getHeaders()['content-range'][0]);
        $client->request('GET', $this->public, ['headers' => ['Range' => 'bytes=0-2', 'If-Range' => '"mismatch"']]);
        self::assertTrue(hash_equals($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent()));

        foreach (['bytes=garbage', 'bytes=0-1,4-5'] as $range) {
            $client->request('GET', $this->public, ['headers' => ['Range' => $range]]);
            self::assertTrue(hash_equals($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent()));
        }
        $unsatisfiable = $client->request('GET', $this->public, ['headers' => ['Range' => 'bytes=999999-']]);
        self::assertSame(416, $unsatisfiable->getStatusCode());
        self::assertSame('0', $unsatisfiable->getHeaders(false)['content-length'][0]);
        self::assertStringContainsString('no-store', $unsatisfiable->getHeaders(false)['cache-control'][0]);
        $original = $client->request('GET', '/api/admin/media/' . $this->id . '/original');
        self::assertSame($this->originalBytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertStringStartsWith('attachment;', $original->getHeaders()['content-disposition'][0]);
        $modified = $client->request('GET', $this->public, ['headers' => ['If-Modified-Since' => 'Sun, 08 Nov 2099 00:00:00 GMT']]);
        self::assertSame(200, $modified->getStatusCode());
        self::assertArrayNotHasKey('last-modified', $modified->getHeaders());
        self::assertSame($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
        $this->release($client, 2, false);
        $denied = $client->request('GET', $this->public, ['headers' => ['If-None-Match' => $etag, 'Range' => 'bytes=0-2']]);
        self::assertSame(404, $denied->getStatusCode());
        self::assertSame('', $denied->getContent(false));
        $client->request('GET', $this->private);
        self::assertTrue(hash_equals($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent()));
        self::assertNull(self::getContainer()->get(MediaReferences::class)->publicImage($this->id, 'en'));
        $replay = $client->request('POST', '/api/admin/media/' . $this->id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1, 'released' => true]]);
        self::assertSame(409, $replay->getStatusCode());
        self::assertSame('protected', $client->request('GET', '/api/admin/media/' . $this->id)->toArray()['releaseState']);
    }

    public function testEveryAddressButTheCurrentOneRedirectsOnceAndOnlyWhileTheImageIsReleased(): void
    {
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\SettingsSeeder::class)->seed();
        $client = $this->client(Profile::Editorial);
        $guest = $this->client(null);
        $wrong = str_replace('private-alt-canary-8.webp', 'another-name-8.webp', $this->public);
        $encoded = str_replace('private-alt-canary-8.webp', 'private%2Dalt%2Dcanary-8.webp', $this->public);
        $conditions = [[], ['Range' => 'bytes=0-3'], ['If-None-Match' => '*'], ['If-Modified-Since' => 'Sun, 08 Nov 2099 00:00:00 GMT']];
        $unavailable = function (array $addresses) use ($guest, $conditions): void {
            $answers = [];

            foreach ($addresses as $address) {
                foreach (['GET', 'HEAD'] as $method) {
                    foreach ($conditions as $headers) {
                        $denied = $guest->request($method, $address, ['headers' => $headers]);
                        $answers[] = [$denied->getStatusCode(), $denied->getContent(false), $denied->getHeaders(false)['cache-control'][0], isset($denied->getHeaders(false)['location']), isset($denied->getHeaders(false)['etag'])];
                    }
                }
            }
            // No form tells more than another: a name never shows whether a withheld image exists or what it is called.
            self::assertSame([[404, '', 'no-store, private', false, false]], array_values(array_unique($answers, SORT_REGULAR)));
        };
        $unavailable([$this->public, $this->unnamed, $wrong, $encoded]);
        $released = $this->release($client, 1, true);
        self::assertSame($this->public, $released['publicUrl']);
        $asset = self::getContainer()->get(EntityManagerInterface::class)->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('private-alt-canary', $asset->publicName);
        // The stored address is the identity of the previews and never gets the name.
        self::assertSame($this->unnamed, $asset->variants[0]['url']);
        $current = $guest->request('GET', $this->public);
        self::assertSame(200, $current->getStatusCode());
        $etag = $current->getHeaders()['etag'][0];
        self::assertSame($this->previewBytes, $guest->getKernelBrowser()->getInternalResponse()->getContent());
        // An encoded current name is the current name: no redirect, so no loop.
        self::assertSame(200, $guest->request('GET', $encoded)->getStatusCode());
        $moved = function (string $from, string $to) use ($guest, $etag): void {
            foreach (['GET', 'HEAD'] as $method) {
                // A validator or a range that was valid for the bytes never turns the redirect into 304 or 206.
                foreach ([[], ['Range' => 'bytes=0-3'], ['If-None-Match' => $etag], ['If-None-Match' => '*'], ['Range' => 'bytes=0-3', 'If-Range' => $etag]] as $headers) {
                    $redirect = $guest->request($method, $from, ['headers' => $headers]);
                    self::assertSame(301, $redirect->getStatusCode(), $method . ' ' . $from . ' ' . json_encode($headers, JSON_THROW_ON_ERROR));
                    self::assertSame([$to], $redirect->getHeaders(false)['location']);
                    // Permanent, but checked again each time: a cached redirect would loop after a rename there and back.
                    self::assertSame('must-revalidate, no-cache, public', $redirect->getHeaders(false)['cache-control'][0]);
                    self::assertSame('', $redirect->getContent(false));
                    self::assertArrayNotHasKey('etag', $redirect->getHeaders(false));
                    self::assertArrayNotHasKey('content-range', $redirect->getHeaders(false));
                    self::assertStringNotContainsString('CANARY', implode(' ', array_merge(...array_values(array_diff_key($redirect->getHeaders(false), ['location' => true])))));
                }
            }
            self::assertSame(200, $guest->request('GET', $to)->getStatusCode(), 'The target answers itself, so one redirect is the whole chain.');
            self::assertSame($this->previewBytes, $guest->getKernelBrowser()->getInternalResponse()->getContent());
        };
        $moved($this->unnamed, $this->public);
        $moved($wrong, $this->public);

        // A new title or default language does not move the address; only the name does.
        $titled = $client->request('PATCH', '/api/admin/media/' . $this->id, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'], 'body' => json_encode(['version' => $released['version'], 'title' => ['en' => 'A corrected title'], 'alt' => ['en' => 'A corrected description']], JSON_THROW_ON_ERROR)]);
        self::assertSame(200, $titled->getStatusCode(), $titled->getContent(false));
        self::assertSame($this->public, $titled->toArray()['publicUrl']);
        self::assertSame(1, self::db()->createQueryBuilder()->update('settings')->set('default_locale', ':locale')->setParameter('locale', 'de')->executeStatement());
        self::assertSame($this->public, $client->request('GET', '/api/admin/media/' . $this->id)->toArray()['publicUrl']);
        self::assertSame(200, $guest->request('GET', $this->public)->getStatusCode());

        // A, then B, then A again: each time exactly the other name redirects, and the current one answers.
        $second = str_replace('private-alt-canary-8.webp', 'second-name-8.webp', $this->public);

        foreach ([['second-name', $second, $this->public], ['private-alt-canary', $this->public, $second]] as [$name, $now, $before]) {
            $em = self::getContainer()->get(EntityManagerInterface::class);
            $asset = $em->find(MediaAsset::class, $this->id);
            self::assertInstanceOf(MediaAsset::class, $asset);
            $em->refresh($asset);
            $asset->name($name);
            $em->flush();
            self::assertSame($now, $client->request('GET', '/api/admin/media/' . $this->id)->toArray()['publicUrl']);
            $reference = self::getContainer()->get(MediaReferences::class)->publicImage($this->id, 'en');
            self::assertNotNull($reference);
            self::assertSame($now, $reference['variants'][0]['url']);
            self::assertSame($this->unnamed, $asset->variants[0]['url']);
            $moved($before, $now);
            $moved($this->unnamed, $now);
            $moved($wrong, $now);
        }
        $version = $client->request('GET', '/api/admin/media/' . $this->id)->toArray()['version'];
        $this->release($client, $version, false);
        $unavailable([$this->public, $second, $this->unnamed, $wrong, $encoded]);
    }

    /** The four places that build a public address agree, so no page mixes two forms of one image. */
    /**
     * Every image that was public before names existed is in this state, and every image a client releases without a
     * name: the upgrade names nothing, and no release makes a name up (#2596).
     */
    public function testAnImageWithoutANameKeepsItsPlainAddressAndEveryProducerNamesThatOne(): void
    {
        $client = $this->client(Profile::Editorial);
        $unseen = $this->release($client, 1, true, false);
        self::assertSame([null, $this->unnamed], [$unseen['publicName'], $unseen['publicUrl']]);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->clear();
        // The producers are asked while the editor is the one signed in: the publish dialog answers to staff only.
        $asset = $em->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertNull($asset->publicName);
        self::assertSame(array_fill(0, 3, $this->unnamed), [
            $asset->toItem()['publicUrl'],
            self::getContainer()->get(MediaReferences::class)->publicImages([$this->id], 'en')[$this->id]['variants'][0]['url'] ?? null,
            self::getContainer()->get(\App\Core\Media\Application\MediaPublication::class)->inspect($this->id)['asset']['publicUrl'] ?? null,
        ]);
        $guest = $this->client(null);

        foreach (['GET', 'HEAD'] as $method) {
            $plain = $guest->request($method, $this->unnamed);
            self::assertSame(200, $plain->getStatusCode());
            self::assertArrayNotHasKey('location', $plain->getHeaders(false));
        }
        $etag = $guest->request('GET', $this->unnamed)->getHeaders()['etag'][0];
        self::assertSame($this->previewBytes, $guest->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame(304, $guest->request('GET', $this->unnamed, ['headers' => ['If-None-Match' => $etag]])->getStatusCode());

        // A name somebody guesses, the former one and the word of the rule all move to the plain address.
        foreach ([$this->public, str_replace('private-alt-canary-8.webp', 'image-8.webp', $this->public), str_replace('private-alt-canary-8.webp', 'another-name-8.webp', $this->public)] as $named) {
            $moved = $guest->request('GET', $named, ['headers' => ['If-None-Match' => $etag]]);
            self::assertSame(301, $moved->getStatusCode(), $named);
            self::assertSame([$this->unnamed], $moved->getHeaders(false)['location']);
        }

        // A withdrawal and a new release without a name leave it unnamed; the release of the library sends the name
        // it shows, and then the plain address moves.
        $withdrawn = $this->release($client, $asset->version, false);
        self::assertSame(404, $guest->request('GET', $this->unnamed)->getStatusCode());
        $plain = $this->release($client, $withdrawn['version'], true, false);
        self::assertSame([null, $this->unnamed], [$plain['publicName'], $plain['publicUrl']]);
        $again = $this->release($client, $this->release($client, $plain['version'], false)['version'], true);
        self::assertSame($this->public, $again['publicUrl']);
        self::assertSame([$this->public], $guest->request('GET', $this->unnamed)->getHeaders(false)['location']);
    }

    public function testAllProducersBuildTheSameNamedAddress(): void
    {
        $client = $this->client(Profile::Editorial);
        $publication = self::getContainer()->get(\App\Core\Media\Application\MediaPublication::class);
        self::assertNull($publication->inspect($this->id)['asset']['publicUrl'] ?? null);
        $released = $this->release($client, 1, true);
        $asset = self::getContainer()->get(EntityManagerInterface::class)->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::getContainer()->get(EntityManagerInterface::class)->refresh($asset);
        $reference = self::getContainer()->get(MediaReferences::class)->publicImages([$this->id], 'en')[$this->id] ?? null;
        self::assertNotNull($reference);
        $delivered = self::getContainer()->get(MediaDelivery::class)->preview($this->id, explode('/', $this->public)[3], 8, true);
        self::assertSame(array_fill(0, 5, $this->public), [
            $released['publicUrl'],
            $asset->toItem()['publicUrl'],
            $reference['variants'][0]['url'],
            $publication->inspect($this->id)['asset']['publicUrl'] ?? null,
            $delivered->address,
        ]);
        // The staff preview has no name and no public address to redirect to.
        self::assertNull(self::getContainer()->get(MediaDelivery::class)->preview($this->id, explode('/', $this->private)[6], 8, false)->address);
        self::assertSame($this->private, self::getContainer()->get(\App\Core\Media\Application\MediaPreviews::class)->previewImages([$this->id], 'en')[$this->id]['variants'][0]['url']);
    }

    /**
     * No release makes a name up (#2596, R-35-30b). An image whose alt text is its file name, as an upload wrote it
     * before #2598, goes public without a word of it in an address, unless the request carries the name somebody was
     * shown. A name is
     * checked like a typed one: what the website masks (R-95-05a) is in no address and in no Location header.
     */
    public function testAReleaseStoresOnlyTheNameItsRequestCarriesAndNeverTheWordsOfAFileNameOrATelephoneNumber(): void
    {
        $client = $this->client(Profile::Editorial);
        $guest = $this->client(null);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        // An older picture: its alt text is its file name, and the rule proposes it.
        $em->getConnection()->update('media_asset', ['alt' => ['en' => 'Private filename canary']], ['id' => $this->id], ['alt' => \Doctrine\DBAL\Types\Types::JSON]);
        $em->clear();
        self::assertSame('private-filename-canary', $client->request('GET', '/api/admin/media/' . $this->id)->toArray()['publicNameSuggestion']);
        $send = fn (array $body): \Symfony\Contracts\HttpClient\ResponseInterface => $client->request('POST', '/api/admin/media/' . $this->id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);

        // A refused name changes nothing; a withdrawal takes none.
        foreach ([['0211-7654321', 'contact_data'], ['call-0211-7654321', 'contact_data'], ['Private Filename', 'invalid'], ['con', 'invalid'], ['', 'invalid'], [null, 'invalid'], [7, 'invalid']] as [$name, $code]) {
            $refused = $send(['version' => 1, 'released' => true, 'publicName' => $name]);
            self::assertSame(422, $refused->getStatusCode(), json_encode($name, JSON_THROW_ON_ERROR));
            self::assertSame([['field' => 'publicName', 'code' => $code]], array_map(static fn (array $row): array => ['field' => $row['field'], 'code' => $row['code']], $refused->toArray(false)['violations']));
        }
        self::assertSame(422, $send(['version' => 1, 'released' => false, 'publicName' => 'harbour'])->getStatusCode());
        self::assertSame([1, 'protected', null], array_map(fn (string $key): mixed => $client->request('GET', '/api/admin/media/' . $this->id)->toArray()[$key], ['version', 'releaseState', 'publicName']));

        // A client that never saw a name sends none: the image is public, and nothing of the file name is in its address.
        $unseen = $send(['version' => 1, 'released' => true]);
        self::assertSame(200, $unseen->getStatusCode(), $unseen->getContent(false));
        $item = $unseen->toArray();
        self::assertSame([null, $this->unnamed, 'public'], [$item['publicName'], $item['publicUrl'], $item['releaseState']]);
        self::assertStringNotContainsStringIgnoringCase('filename', $item['publicUrl']);
        self::assertNull(json_decode((string) file_get_contents($this->storage . '/private/' . $this->id . '/record.json'), true, flags: JSON_THROW_ON_ERROR)['publicName']);
        $plain = $guest->request('GET', $this->unnamed);
        self::assertSame(200, $plain->getStatusCode());
        self::assertArrayNotHasKey('location', $plain->getHeaders(false));
        // The proposal as an address is one more name that was never given: it moves to the plain address.
        $guessed = $guest->request('GET', str_replace('/8.webp', '/private-filename-canary-8.webp', $this->unnamed));
        self::assertSame([301, [$this->unnamed]], [$guessed->getStatusCode(), $guessed->getHeaders(false)['location']]);

        // A title that is a telephone number proposes nothing of it, and the digits as a name redirect to an address without them.
        $titled = $this->rename($client, ['version' => $item['version'], 'title' => ['en' => '0211_7654321'], 'alt' => ['en' => '0211_7654321']])->toArray();
        self::assertSame([null, 'image'], [$titled['publicName'], $titled['publicNameSuggestion']]);
        $withdrawn = $send(['version' => $titled['version'], 'released' => false])->toArray();
        $named = $send(['version' => $withdrawn['version'], 'released' => true, 'publicName' => $titled['publicNameSuggestion']])->toArray();
        $current = str_replace('/8.webp', '/image-8.webp', $this->unnamed);
        self::assertSame(['image', $current], [$named['publicName'], $named['publicUrl']]);

        foreach (['0211-7654321-8.webp', '0211_7654321-8.webp', '8.webp'] as $file) {
            $moved = $guest->request('GET', str_replace('/8.webp', '/' . $file, $this->unnamed));
            // An underscore is no name at all, so that address was never one.
            self::assertContains($moved->getStatusCode(), '0211_7654321-8.webp' === $file ? [404] : [301], $file);
            self::assertStringNotContainsString('7654321', implode(' ', $moved->getHeaders(false)['location'] ?? []));
            self::assertSame(404 === $moved->getStatusCode() ? [] : [$current], $moved->getHeaders(false)['location'] ?? []);
        }

        // The right to release confirms a first name and never renames.
        $again = $send(['version' => $send(['version' => $named['version'], 'released' => false])->toArray()['version'], 'released' => true, 'publicName' => 'another-name'])->toArray();
        self::assertSame(['image', $current], [$again['publicName'], $again['publicUrl']]);
    }

    public function testAnEditorRenamesAReleasedImageAndEveryProducerFollowsWhileOldAddressesRedirect(): void
    {
        $client = $this->client(Profile::Editorial);
        $record = $this->storage . '/private/' . $this->id . '/record.json';
        $suggested = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertNull($suggested['publicName']);
        self::assertSame('private-alt-canary', $suggested['publicNameSuggestion'], 'The editor sees the name before the release sends it.');
        $released = $this->release($client, 1, true);
        self::assertSame('private-alt-canary', $released['publicName']);
        self::assertSame('private-alt-canary', json_decode((string) file_get_contents($record), true, flags: JSON_THROW_ON_ERROR)['publicName'], 'The release records the name it gave.');
        $renamed = $this->rename($client, ['version' => $released['version'], 'publicName' => 'harbour-2026']);
        self::assertSame(200, $renamed->getStatusCode(), $renamed->getContent(false));
        $item = $renamed->toArray();
        $current = str_replace('private-alt-canary', 'harbour-2026', $this->public);
        self::assertSame(['harbour-2026', $current, $released['version'] + 1, $released['releaseRevision']], [$item['publicName'], $item['publicUrl'], $item['version'], $item['releaseRevision']]);
        self::assertSame('harbour-2026', json_decode((string) file_get_contents($record), true, flags: JSON_THROW_ON_ERROR)['publicName']);
        // The next page view: every producer reads the name with the row, no content was written.
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        self::assertSame($current, self::getContainer()->get(MediaReferences::class)->publicImages([$this->id], 'en')[$this->id]['variants'][0]['url'] ?? null);
        self::assertSame($current, self::getContainer()->get(\App\Core\Media\Application\MediaPublication::class)->inspect($this->id)['asset']['publicUrl'] ?? null);
        $anonymous = $this->client(null);
        self::assertSame(200, $anonymous->request('GET', $current)->getStatusCode());
        self::assertSame($this->previewBytes, $anonymous->getKernelBrowser()->getInternalResponse()->getContent());

        foreach ([$this->public, $this->unnamed] as $old) {
            $moved = $anonymous->request('GET', $old);
            self::assertSame(301, $moved->getStatusCode());
            self::assertSame($current, $moved->getHeaders(false)['location'][0]);
        }
        // Renaming needs `media.update` and not `media.publish`, like the alt text, which is public at once as well. The
        // permission of a route is its declared action (R-32-39); a second rename of the public image goes through.
        $actions = [];

        foreach (self::getContainer()->get('router')->getRouteCollection() as $route) {
            if (\in_array($route->getPath(), ['/api/admin/media/{id}', '/api/admin/media/bulk-name', '/api/admin/media/{id}/release'], true) && [] !== array_intersect($route->getMethods(), ['PATCH', 'POST'])) {
                $actions[$route->getPath()] = $route->getDefault('_action');
            }
        }
        ksort($actions);
        self::assertSame(['/api/admin/media/bulk-name' => 'media.update', '/api/admin/media/{id}' => 'media.update', '/api/admin/media/{id}/release' => 'media.publish'], $actions);
        $second = $this->rename($client, ['version' => $item['version'], 'publicName' => 'harbour-view']);
        self::assertSame(200, $second->getStatusCode(), $second->getContent(false));
        $item = $second->toArray();
        $current = str_replace('private-alt-canary', 'harbour-view', $this->public);
        self::assertSame(['harbour-view', $current], [$item['publicName'], $item['publicUrl']]);
        self::assertSame(200, $anonymous->request('GET', $current)->getStatusCode());

        // Nothing is derived at a save: an emptied name with a new title in the same request stores no name, whatever the
        // title says. The image is public under the plain address again, and the name that was current redirects there.
        $emptied = $this->rename($client, ['version' => $item['version'], 'publicName' => null, 'title' => ['en' => 'Mueller left in May']])->toArray();
        self::assertSame([null, $this->unnamed, 'mueller-left-in-may'], [$emptied['publicName'], $emptied['publicUrl'], $emptied['publicNameSuggestion']]);
        self::assertNull(json_decode((string) file_get_contents($record), true, flags: JSON_THROW_ON_ERROR)['publicName']);
        self::assertSame(200, $anonymous->request('GET', $this->unnamed)->getStatusCode());
        self::assertSame([$this->unnamed], $anonymous->request('GET', $current)->getHeaders(false)['location'], 'A name that was current becomes one more old address.');
        // The name the form showed is the one that is stored; a later title leaves it alone, and a withdrawal keeps it.
        $ruled = $this->rename($client, ['version' => $emptied['version'], 'publicName' => 'quay-wall'])->toArray();
        self::assertSame(['quay-wall', str_replace('private-alt-canary', 'quay-wall', $this->public)], [$ruled['publicName'], $ruled['publicUrl']]);
        $titled = $this->rename($client, ['version' => $ruled['version'], 'title' => ['en' => 'Pier']])->toArray();
        self::assertSame(['quay-wall', 'quay-wall'], [$titled['publicName'], $this->release($client, $titled['version'], false)['publicName']]);
        self::assertSame(404, $anonymous->request('GET', str_replace('private-alt-canary', 'quay-wall', $this->public))->getStatusCode());
    }

    public function testOriginPermissionsAndMetadataCannotGrantAndWrongFilesDeny(): void
    {
        foreach ([null, Profile::Contact, Profile::Editorial] as $profile) {
            $client = $this->client($profile);
            $response = $client->request('POST', '/api/admin/media/' . $this->id . '/release', ['json' => ['version' => 1, 'released' => true]]);
            self::assertContains($response->getStatusCode(), [401, 403]);
        }
        $client = $this->client(Profile::Admin);
        $patch = $client->request('PATCH', '/api/admin/media/' . $this->id, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'], 'body' => '{"version":1,"released":true}']);
        self::assertSame(422, $patch->getStatusCode());
        $this->release($client, 1, true);

        foreach ([str_replace('-8.webp', '-9.webp', $this->public), str_replace('/8.webp', '/9.webp', $this->unnamed), str_replace('/v1-', '/v2-', $this->public), str_replace('/v1-', '/v2-', $this->unnamed), '/_media/protected/' . $this->id, '/media/' . $this->id . '/original', $this->public . '/manifest.json'] as $url) {
            self::assertSame(404, $client->request('GET', $url)->getStatusCode());
        }
        $file = self::getContainer()->get(MediaDelivery::class)->preview($this->id, explode('/', $this->public)[3], 8, true)->path;
        unlink($file);
        symlink($this->storage . '/private/' . $this->id . '/original', $file);
        self::assertSame(404, $client->request('GET', $this->public)->getStatusCode());
        self::assertSame(404, $client->request('GET', $this->private)->getStatusCode());
    }

    public function testNewVariantAndDeletedRowCannotInheritAuthorityFromRemainingFiles(): void
    {
        $client = $this->client(Profile::Admin);
        $this->release($client, 1, true);
        $existing = self::getContainer()->get(MediaDelivery::class)->preview($this->id, explode('/', $this->public)[3], 8, true);
        $newFile = dirname($existing->path) . '/4.webp';
        $image = imagecreatetruecolor(4, 4);
        self::assertNotFalse($image);
        imagewebp($image, $newFile);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->addVariant(4, 4, (int) filesize($newFile));
        $em->flush();
        $newPublic = str_replace('-8.webp', '-4.webp', $this->public);

        foreach ([$newPublic, str_replace('/8.webp', '/4.webp', $this->unnamed)] as $unreleased) {
            self::assertSame(404, $client->request('GET', $unreleased, ['headers' => ['Range' => 'bytes=0-3', 'If-None-Match' => '*']])->getStatusCode());
        }
        self::assertSame(200, $client->request('GET', str_replace('/8.webp', '/4.webp', $this->private))->getStatusCode());
        self::db()->createQueryBuilder()->delete('media_asset')->where('id = :id')->setParameter('id', $this->id)->executeStatement();
        self::assertFileExists($existing->path);
        self::assertFileExists($newFile);

        foreach ([$this->public, $this->unnamed, $this->private, '/api/admin/media/' . $this->id . '/original'] as $url) {
            $denied = $client->request('HEAD', $url, ['headers' => ['Range' => 'bytes=0-3', 'If-None-Match' => '*']]);
            self::assertSame(404, $denied->getStatusCode());
            self::assertStringContainsString('no-store', $denied->getHeaders(false)['cache-control'][0]);
            self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
            self::assertArrayNotHasKey('content-range', $denied->getHeaders(false));
        }
    }

    public function testInactiveSessionIsRevalidatedBeforePrivateHeadAndRange(): void
    {
        $client = $this->client(null);
        $id = self::staff(Uuid::v7()->toRfc4122() . '@example.invalid', profiles: [Profile::Editorial]);
        self::signInAs($client, $id);
        self::assertSame(200, $client->request('GET', $this->private)->getStatusCode());
        self::db()->createQueryBuilder()->update('app_user')->set('status', ':status')->where('id = :id')->setParameter('status', 'deactivated')->setParameter('id', $id)->executeStatement();

        foreach (['GET', 'HEAD'] as $method) {
            $denied = $client->request($method, $this->private, ['headers' => ['Range' => 'bytes=0-3', 'If-None-Match' => '*']]);
            self::assertSame(401, $denied->getStatusCode());
            self::assertStringContainsString('no-store', $denied->getHeaders(false)['cache-control'][0]);
            self::assertArrayNotHasKey('content-range', $denied->getHeaders(false));
            self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
        }
    }

    /** A page must name the current address itself: a redirect per picture would double the requests of every visit. */
    public function testAPostWithTeaserBodyImageAndGalleryNamesOnlyAddressesThatAnswerWithoutARedirect(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->alt = ['en' => 'Grüße aus Köln: Straße & Café'];
        $post = new \App\Core\Blog\Domain\Post(Uuid::v7()->toRfc4122(), [], 'published', new \DateTimeImmutable('2000-01-01'), $this->id);
        $source = "```bx-image\n" . json_encode(['id' => $this->id], JSON_THROW_ON_ERROR) . "\n```\n\n~~~bx-gallery\n" . json_encode(['items' => [['id' => $this->id, 'alt' => 'In the gallery', 'align' => 'full']]], JSON_THROW_ON_ERROR) . "\n~~~";
        $em->persist($post);
        $em->persist(new \App\Core\Blog\Domain\PostTranslation(Uuid::v7()->toRfc4122(), $post->id, 'en', 'Named pictures', 'named-pictures-test', '', $source));
        $em->flush();
        $editor = $this->client(Profile::Editorial);
        // The library shows what the rule proposes for this alt text, and its release sends that name.
        // An English text loses the dots only; the German rule is for German texts. A sign is no word.
        $this->shown = $editor->request('GET', '/api/admin/media/' . $this->id)->toArray()['publicNameSuggestion'];
        self::assertSame('grusse-aus-koln-strasse-cafe', $this->shown);
        $this->release($editor, 1, true);
        $named = str_replace('private-alt-canary', 'grusse-aus-koln-strasse-cafe', $this->public);
        $guest = $this->client(null);
        $detail = $guest->request('GET', '/api/blog/posts/en/named-pictures-test')->toArray();
        self::assertGreaterThanOrEqual(2, substr_count($detail['bodyHtml'], '<img'), 'The body image and the gallery are both on the page.');
        $pages = ['detail' => $detail, 'listing' => $guest->request('GET', '/api/blog/posts?locale=en')->toArray()];
        $seen = 0;

        foreach ($pages as $name => $page) {
            self::assertGreaterThan(0, preg_match_all('#/media/[^"\'\s,\\\\<>]+#', html_entity_decode(json_encode($page, JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES)), $found), $name);

            foreach ($found[0] as $address) {
                self::assertSame($named, $address, $name);
                ++$seen;
            }
        }
        // The teaser of the post and of the listing, the body image and the gallery.
        self::assertGreaterThanOrEqual(4, $seen);

        foreach (['GET', 'HEAD'] as $method) {
            $answer = $guest->request($method, $named);
            self::assertSame(200, $answer->getStatusCode());
            self::assertArrayNotHasKey('location', $answer->getHeaders(false));
        }
        self::assertSame(301, $guest->request('GET', $this->unnamed)->getStatusCode());
    }

    public function testPublicBlogOmitsProtectedIdAndPerInsertCanariesWhileAuthorizedPreviewWorks(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $post = new \App\Core\Blog\Domain\Post(Uuid::v7()->toRfc4122(), [], 'published', new \DateTimeImmutable('2000-01-01'), $this->id);
        $source = "```bx-image\n" . json_encode(['id' => $this->id, 'caption' => 'PRIVATE-PER-INSERT-CANARY'], JSON_THROW_ON_ERROR) . "\n```";
        $em->persist($post);
        $em->persist(new \App\Core\Blog\Domain\PostTranslation(Uuid::v7()->toRfc4122(), $post->id, 'en', 'Public title', 'protected-preview-test', '', $source));
        $em->flush();
        $editor = $this->client(Profile::Editorial);
        $preview = $editor->request('POST', '/api/admin/blog/preview', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['locale' => 'en', 'bodyMarkdown' => $source]])->toArray();
        self::assertStringContainsString($this->private, $preview['bodyHtml']);
        self::assertStringContainsString('PRIVATE-PER-INSERT-CANARY', $preview['bodyHtml']);

        foreach ([$editor, $this->client(null)] as $client) {
            foreach (['/api/blog/posts?locale=en', '/api/blog/posts/en/protected-preview-test'] as $url) {
                $public = $client->request('GET', $url)->getContent();

                foreach ([$this->id, '/api/admin/media/', 'PRIVATE-', 'releaseEvidence', 'sourceHash'] as $canary) {
                    self::assertStringNotContainsString($canary, $public);
                }
            }
        }
        $this->release($editor, 1, true);
        $public = $editor->request('GET', '/api/blog/posts/en/protected-preview-test')->toArray();
        self::assertSame($this->id, $public['teaserMediaId']);
        self::assertStringContainsString($this->public, $public['bodyHtml']);
        self::assertStringNotContainsString('/api/admin/media/', $public['bodyHtml']);
        $campaign = self::getContainer()->get(\App\Core\Newsletter\Application\CampaignRenderer::class);
        $mailSource = '![1816-trash-image-canary](media:' . $this->id . ')';
        self::assertStringContainsString($this->public, $campaign->render($mailSource, 'en')['html']);
        $blocks = self::getContainer()->get(\App\Core\Content\Application\Blocks\PublicBlocks::class);
        $block = new \App\Core\Content\Domain\Block(Uuid::v7()->toRfc4122(), 'image', 1, ['media' => $this->id, 'variant' => 'full'], []);
        self::assertStringContainsString($this->public, json_encode($blocks->project([$block], 'en'), JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));
        $gallery = "~~~bx-gallery\n" . json_encode(['items' => [['id' => $this->id, 'alt' => '1816-gallery-canary', 'align' => 'full']]], JSON_THROW_ON_ERROR) . "\n~~~";
        $body = self::getContainer()->get(\App\Core\Blog\Application\BlogBody::class);
        self::assertStringContainsString($this->public, $body->toSafeHtml($gallery, 'en'));

        $usages = $editor->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray();
        $trash = $editor->request('POST', '/api/admin/media/' . $this->id . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 2, 'confirm' => true, 'usageRevision' => $usages['revision']]])->toArray();
        self::assertStringNotContainsString($this->public, $campaign->render($mailSource, 'en')['html']);
        self::assertSame([], $blocks->project([$block], 'en'));
        self::assertStringNotContainsString($this->public, $body->toSafeHtml($gallery, 'en'));

        try {
            self::getContainer()->get(\App\Core\Newsletter\Application\CampaignImages::class)->assertPublic(['en' => ['subject' => 'Canary', 'preheader' => '', 'body' => $mailSource]]);
            self::fail('Campaign validation cannot accept a trashed image.');
        } catch (\App\Core\Shared\Application\Rejected $error) {
            self::assertSame([['field' => 'content.en.body', 'code' => 'image_not_public']], $error->violations);
        }

        $after = $editor->request('GET', '/api/blog/posts/en/protected-preview-test')->toArray();
        self::assertNull($after['teaserMedia']);
        self::assertStringNotContainsString($this->public, $after['bodyHtml']);
        $preview = $editor->request('POST', '/api/admin/blog/preview', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['locale' => 'en', 'bodyMarkdown' => $source]])->toArray();
        self::assertStringNotContainsString($this->private, $preview['bodyHtml']);
        self::assertSame($usages, $editor->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray());
        $restored = $editor->request('POST', '/api/admin/media/' . $this->id . '/restore', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $trash['version']]])->toArray();
        self::assertNull($editor->request('GET', '/api/blog/posts/en/protected-preview-test')->toArray()['teaserMedia']);
        $this->release($editor, $restored['version'], true);
        self::assertStringContainsString($this->public, $editor->request('GET', '/api/blog/posts/en/protected-preview-test')->toArray()['bodyHtml']);
        self::assertStringContainsString($this->public, $campaign->render($mailSource, 'en')['html']);
    }

    public function testReplacementNeedsFreshApprovalAfterAnInterveningRelease(): void
    {
        $editor = $this->client(Profile::Editorial);
        [$version, $newUrl] = $this->queueDifferentImage($editor, 1);
        $reviewer = $this->client(Profile::Editorial);
        $released = $this->release($reviewer, $version, true);
        self::assertSame($this->public, $released['publicUrl']);
        $guest = $this->client(null);
        self::assertSame(200, $guest->request('GET', $this->public)->getStatusCode());
        self::assertSame($this->previewBytes, $guest->getKernelBrowser()->getInternalResponse()->getContent());

        $this->finishReplacement();
        $ready = $reviewer->request('GET', '/api/admin/media/' . $this->id)->toArray();
        // v3.10.0 validates the public profile against the active source before reading the file.
        $stored = self::getContainer()->get(EntityManagerInterface::class)->find(MediaAsset::class, $this->id);
        self::assertNotNull($stored?->releasedProfile);
        self::assertTrue(ImageProfile::valid($stored->releasedProfile, $stored->hash));
        self::assertSame($stored->releasedProfile, $stored->profile());
        self::assertSame(200, $reviewer->request('GET', $this->private)->getStatusCode());
        self::assertSame($this->previewBytes, $reviewer->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame(200, $reviewer->request('GET', $ready['originalUrl'])->getStatusCode());
        self::assertSame($stored->regeneration['replacement']['hash'] ?? null, hash('sha256', $reviewer->getKernelBrowser()->getInternalResponse()->getContent()));
        self::assertSame('succeeded', $ready['regeneration']['status']);
        self::assertSame(404, $guest->request('GET', $newUrl)->getStatusCode());
        self::assertSame($this->public, $ready['publicUrl']);
        self::assertFalse($ready['releaseCurrent']);
        self::assertSame($released['releaseRevision'], $ready['releaseRevision']);
        $reference = self::getContainer()->get(MediaReferences::class)->publicImage($this->id, 'en');
        self::assertSame($this->public, $reference['variants'][0]['url'] ?? null);
        self::assertSame('released', self::getContainer()->get(\App\Core\Media\Application\MediaPublication::class)->inspect($this->id)['state']);
        self::assertSame(200, $guest->request('GET', $this->public)->getStatusCode());
        self::assertSame($this->previewBytes, $guest->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame(200, $reviewer->request('GET', $ready['variants'][0]['url'])->getStatusCode());
        $reviewed = $reviewer->getKernelBrowser()->getInternalResponse()->getContent();
        self::assertNotSame($this->previewBytes, $reviewed);
        self::assertSame($newUrl, $this->release($reviewer, $ready['version'], true)['publicUrl']);
        self::assertSame(200, $guest->request('GET', $newUrl)->getStatusCode());
        self::assertSame($reviewed, $guest->getKernelBrowser()->getInternalResponse()->getContent());
    }

    #[TestWith(['release'])]
    #[TestWith(['withdraw'])]
    #[TestWith(['trash'])]
    public function testStagedActivationRetainsPrivateOriginalsUntilPruning(string $action): void
    {
        $editor = $this->client(Profile::Editorial);
        $guest = $this->client(null);
        $folder = $this->storage . '/private/' . $this->id . '/';
        $url = '/api/admin/media/' . $this->id;
        $initial = 'withdraw' === $action ? 'original' : 'original.png';

        if ('original' === $initial) {
            rename($folder . 'original.png', $folder . $initial);
        }
        $older = [$initial => $this->originalBytes];
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $version = 1;

        // B is never released. C becomes public while D is being prepared.
        foreach ([0xFF0000, 0x0000FF] as $colour) {
            $this->queueDifferentImage($editor, $version, $colour);
            $entities->clear();
            $this->finishReplacement();
            $version = $editor->request('GET', $url)->toArray()['version'];
        }

        $paths = glob($folder . 'original-*.png');
        self::assertIsArray($paths);

        foreach ($paths as $path) {
            $older[basename($path)] = file_get_contents($path);
        }
        self::assertCount(3, $older);
        [$version] = $this->queueDifferentImage($editor, $version);
        $this->release($editor, $version, true);
        $entities->clear();
        $this->finishReplacement();
        $ready = $editor->request('GET', $url)->toArray();
        self::assertFalse($ready['releaseCurrent']);
        self::assertSame(200, $editor->request('GET', $ready['originalUrl'])->getStatusCode());
        $replacement = $editor->getKernelBrowser()->getInternalResponse()->getContent();
        self::assertNotSame($this->originalBytes, $replacement);
        $staged = 'original-' . hash('sha256', $replacement) . '.png';
        $all = $older + [$staged => $replacement];
        self::assertCount(4, $all);
        $private = function (?string $publicUrl) use ($guest, $all, $url): void {
            if (null !== $publicUrl) {
                self::assertSame(200, $guest->request('GET', $publicUrl)->getStatusCode());
                self::assertNotContains($guest->getKernelBrowser()->getInternalResponse()->getContent(), $all);
            }
            self::assertSame(401, $guest->request('GET', $url . '/original')->getStatusCode());

            foreach (array_keys($all) as $name) {
                self::assertSame(404, $guest->request('GET', '/media/' . $this->id . '/' . $name)->getStatusCode());
            }
        };
        $private($ready['publicUrl']);
        $records = StorageRecords::at($entities, $this->storage);
        $active = $entities->find(MediaAsset::class, $this->id);
        self::assertNotNull($active);
        touch($folder . 'original-' . $active->hash . '.png', 1);
        touch($folder . $staged, 1);
        self::assertSame(0, $records->prune(30)['count']);

        foreach ($all as $name => $bytes) {
            self::assertSame($bytes, file_get_contents($folder . $name));
        }

        if ('trash' === $action) {
            $result = $editor->request('POST', $url . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $ready['version']]])->toArray();
            self::assertTrue($result['trashed']);
        } else {
            $result = $this->release($editor, $ready['version'], 'release' === $action);
            self::assertSame(200, $editor->request('GET', $result['originalUrl'])->getStatusCode());
            self::assertSame($replacement, $editor->getKernelBrowser()->getInternalResponse()->getContent());
        }
        $private($result['publicUrl']);

        foreach ($older as $name => $bytes) {
            self::assertFileExists($folder . $name);
            self::assertSame($bytes, file_get_contents($folder . $name));
            touch($folder . $name, 1);
        }
        self::assertSame(0, $records->prune(30)['count'], 'Changing file dates cannot shorten retention.');
        $later = new \App\Core\Media\Infrastructure\MediaRecords($entities, $this->storage, new \Psr\Log\NullLogger(), new \App\Tests\Support\FixedClock('2031-04-05'), new \App\Core\Media\Application\MediaWriteLock($this->storage));
        self::assertSame(3, $later->prune(30)['count']);
        self::assertSame(0, $later->prune(30)['count']);

        foreach (array_keys($older) as $name) {
            self::assertFileDoesNotExist($folder . $name);
        }
        self::assertSame($replacement, file_get_contents($folder . $staged));
        $private($result['publicUrl']);
    }

    public function testWithdrawalOfTheOldGrantKeepsTheReplacementPrivate(): void
    {
        $editor = $this->client(Profile::Editorial);
        [$version, $newUrl] = $this->queueDifferentImage($editor, 1);
        $this->release($editor, $version, true);
        $this->finishReplacement();
        $ready = $editor->request('GET', '/api/admin/media/' . $this->id)->toArray();
        $withdrawn = $this->release($editor, $ready['version'], false);
        self::assertNull($withdrawn['publicUrl']);
        self::assertSame($ready['variants'], $withdrawn['variants']);
        $guest = $this->client(null);
        self::assertSame(404, $guest->request('GET', $this->public)->getStatusCode());
        self::assertSame(404, $guest->request('GET', $newUrl)->getStatusCode());
        self::assertSame($newUrl, $this->release($editor, $withdrawn['version'], true)['publicUrl']);
    }

    public function testReplacementOfAnUnchangedPublicImagePublishesTheNewBytes(): void
    {
        $editor = $this->client(Profile::Editorial);
        $released = $this->release($editor, 1, true);
        [, $newUrl] = $this->queueDifferentImage($editor, $released['version']);
        $this->finishReplacement();
        $ready = $editor->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertTrue($ready['releaseCurrent']);
        self::assertSame($newUrl, $ready['publicUrl']);
        $guest = $this->client(null);
        self::assertSame(200, $guest->request('GET', $newUrl)->getStatusCode());
        self::assertNotSame($this->previewBytes, $guest->getKernelBrowser()->getInternalResponse()->getContent());
    }

    public function testTrashDeniesPreviouslyReplacedVariantGrants(): void
    {
        $client = $this->client(Profile::Editorial);
        $this->release($client, 1, true);
        $etag = $client->request('GET', $this->public)->getHeaders()['etag'][0];
        $worker = self::getContainer()->get(MediaRegenerator::class);
        $queued = $worker->replace($this->id, 2, $this->storage . '/private/' . $this->id . '/original.png', 'png', '1816-replaced-grant');
        $asset = self::getContainer()->get(EntityManagerInterface::class)->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertNotNull($asset->regeneration);
        $worker(new RegenerateImage($this->id, $asset->regeneration['generation']));
        $current = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertGreaterThan($queued['version'], $current['version']);
        self::assertNotSame($this->public, $current['publicUrl']);
        self::assertStringEndsWith('/private-alt-canary-8.webp', $current['publicUrl'], 'A replaced file keeps the name.');
        self::assertSame(200, $client->request('GET', $this->public)->getStatusCode());
        self::assertSame(200, $client->request('GET', $current['publicUrl'])->getStatusCode());
        // An old address of the replaced bytes moves to the current name with its own hash, never to the new bytes.
        $moved = $client->request('GET', $this->unnamed, ['headers' => ['If-None-Match' => $etag]]);
        self::assertSame(301, $moved->getStatusCode());
        self::assertSame($this->public, $moved->getHeaders(false)['location'][0]);
        self::assertSame(200, $client->request('POST', '/api/admin/media/' . $this->id . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $current['version']]])->getStatusCode());

        foreach ([$this->public, $this->unnamed, $current['publicUrl']] as $path) {
            foreach (['GET', 'HEAD'] as $method) {
                $denied = $client->request($method, $path, ['headers' => ['If-None-Match' => $etag, 'Range' => 'bytes=0-3']]);
                self::assertSame(404, $denied->getStatusCode());
                self::assertSame('', $denied->getContent(false));
                self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
                self::assertArrayNotHasKey('location', $denied->getHeaders(false));
            }
        }
        self::assertDirectoryExists($this->storage . '/public/' . $this->id . '/' . explode('/', $this->public)[3]);
    }

    public function testTrashAllowsAuthorizedPrivatePreviewButDeniesPublicBytesUntilRestoredAndReleased(): void
    {
        $client = $this->client(Profile::Editorial);
        $item = $this->release($client, 1, true);
        $etag = $client->request('GET', $this->public)->getHeaders()['etag'][0];
        $url = '/api/admin/media/' . $this->id;
        $input = ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $item['version']]];
        $activeDelete = $client->request('DELETE', $url . '?version=' . $item['version'] . '&confirm=true&usageRevision=' . str_repeat('0', 64), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json']]);
        self::assertSame(409, $activeDelete->getStatusCode());
        self::assertSame('state_conflict', $activeDelete->toArray(false)['code']);
        $trash = $client->request('POST', $url . '/trash', $input)->toArray();
        self::assertTrue($trash['trashed']);
        self::assertSame($item['variants'], $trash['variants']);
        self::assertNull($trash['originalUrl']);
        self::assertNull($trash['publicUrl']);
        self::assertSame('protected', $trash['releaseState']);
        self::assertSame($item['alt'], $trash['alt']);
        self::assertSame($item['filename'], $trash['filename']);
        self::assertSame($this->originalBytes, file_get_contents($this->storage . '/private/' . $this->id . '/original.png'));
        self::assertFileDoesNotExist($this->storage . '/private/tombstones/' . $this->id . '.json');
        self::assertSame([], self::getContainer()->get(\App\Core\Media\Application\MediaPreviews::class)->previewImages([$this->id], 'en'));
        self::assertNull(self::getContainer()->get(MediaReferences::class)->publicImage($this->id, 'en'));

        foreach ([$this->public, $url . '/original'] as $path) {
            foreach (['GET', 'HEAD'] as $method) {
                foreach ([[], ['If-None-Match' => $etag], ['Range' => 'bytes=0-3'], ['Range' => 'bytes=999999-'], ['Range' => 'bytes=0-3', 'If-Range' => $etag], ['If-Modified-Since' => 'Sun, 08 Nov 2099 00:00:00 GMT']] as $headers) {
                    $denied = $client->request($method, $path, ['headers' => $headers]);
                    self::assertSame(404, $denied->getStatusCode());
                    self::assertStringContainsString('no-store', $denied->getHeaders(false)['cache-control'][0]);
                    self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
                    self::assertArrayNotHasKey('content-range', $denied->getHeaders(false));

                    if ($path === $this->public) {
                        self::assertSame('', $denied->getContent(false));
                    }
                }
            }
        }
        self::assertSame(422, $client->request('PATCH', $url, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'], 'body' => json_encode(['version' => $trash['version'], 'trashed' => false], JSON_THROW_ON_ERROR)])->getStatusCode());
        $refused = $client->request('PATCH', $url, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'], 'body' => json_encode(['version' => $trash['version'], 'title' => ['en' => '1816-metadata-canary']], JSON_THROW_ON_ERROR)]);
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame('state_conflict', $refused->toArray(false)['code']);
        self::assertSame($trash, $client->request('GET', $url)->toArray());
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $entities->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $entities->refresh($asset);
        $decision = $asset->releaseEvidence['decision'] ?? null;
        self::assertIsArray($decision);
        self::assertSame('revoke', $decision['kind']);
        self::assertSame('trash', $decision['reason']);
        self::assertSame('verified-image-v1', $decision['policy']);
        self::assertSame('explicit-admin-action', $decision['approval']);
        self::assertSame(self::getContainer()->get(\Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface::class)->getToken()?->getUserIdentifier(), $decision['actor']);
        self::assertNotSame('', $decision['actor']);
        self::assertIsString($decision['time']);
        self::assertNotFalse(\DateTimeImmutable::createFromFormat(DATE_ATOM, $decision['time']));
        self::assertSame(200, $client->request('GET', $this->private)->getStatusCode());
        self::assertSame($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertStringContainsString('no-store', $client->request('HEAD', $this->private)->getHeaders()['cache-control'][0]);
        $contact = $this->client(Profile::Contact);
        $denied = $contact->request('GET', $this->private);
        self::assertSame(403, $denied->getStatusCode());
        self::assertStringNotContainsString('PRIVATE', $denied->getContent(false));
        $client = $this->client(Profile::Editorial);
        self::assertSame(409, $client->request('POST', $url . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $trash['version'], 'released' => true]])->getStatusCode());
        self::assertNotContains($this->id, array_column($client->request('GET', '/api/admin/media?scope=all')->toArray()['items'], 'id'));
        $trashPage = $client->request('GET', '/api/admin/media?trashed=true')->toArray();
        self::assertSame([$this->id], array_column($trashPage['items'], 'id'));
        self::assertSame(1, $trashPage['total']);
        self::assertSame(400, $client->request('GET', '/api/admin/media?trashed=garbage')->getStatusCode());

        $restored = $client->request('POST', $url . '/restore', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $trash['version']]])->toArray();
        self::assertFalse($restored['trashed']);
        self::assertSame('protected', $restored['releaseState']);
        self::assertSame(404, $client->request('GET', $this->public)->getStatusCode());
        self::assertSame($item['variants'], $restored['variants']);
        $this->release($client, $restored['version'], true);
        self::assertSame(200, $client->request('GET', $this->public)->getStatusCode());
        self::assertSame($this->previewBytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
    }

    /** @return array{int, string} */
    private function queueDifferentImage(Client $editor, int $version, int $colour = 0x00FF00): array
    {
        $incoming = $this->storage . '/private/' . $this->id . '/incoming.png';
        $image = imagecreatetruecolor(12, 6);
        self::assertNotFalse($image);
        imagefill($image, 0, 0, $colour);
        imagepng($image, $incoming);
        $newUrl = '/media/' . $this->id . '/v2-' . hash_file('sha256', $incoming) . '/' . $this->shown . '-12.webp';
        $queued = $editor->request('POST', '/api/admin/media', [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'multipart/form-data', 'X-Requested-With' => 'XMLHttpRequest'],
            'extra'   => [
                'parameters' => ['duplicateAction' => 'replace', 'replaceId' => $this->id, 'version' => (string) $version, 'operationId' => Uuid::v7()->toRfc4122()],
                'files'      => ['file' => new \Symfony\Component\HttpFoundation\File\UploadedFile($incoming, 'incoming.png', test: true)],
            ],
        ]);
        self::assertSame(202, $queued->getStatusCode(), $queued->getContent(false));

        return [$queued->toArray()['version'], $newUrl];
    }

    private function finishReplacement(): void
    {
        $asset = self::getContainer()->get(EntityManagerInterface::class)->find(MediaAsset::class, $this->id);
        self::assertNotNull($asset?->regeneration);
        self::getContainer()->get(MediaRegenerator::class)(new RegenerateImage($this->id, $asset->regeneration['generation']));
    }

    /** @param array<string, mixed> $patch */
    private function rename(Client $client, array $patch): \Symfony\Contracts\HttpClient\ResponseInterface
    {
        return $client->request('PATCH', '/api/admin/media/' . $this->id, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'], 'body' => json_encode($patch, JSON_THROW_ON_ERROR)]);
    }

    /**
     * A release as the library sends it: with the name it showed. `$named` false is a client that never saw one.
     *
     * @return array<string, mixed>
     */
    private function release(Client $client, int $version, bool $released, bool $named = true): array
    {
        $response = $client->request('POST', '/api/admin/media/' . $this->id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $version, 'released' => $released] + ($released && $named ? ['publicName' => $this->shown] : [])]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    private function client(?Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(Uuid::v7()->toRfc4122() . '@example.invalid', profiles: [$profile]));
        }

        return $client;
    }
}
