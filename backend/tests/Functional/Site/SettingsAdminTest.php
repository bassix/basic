<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Contact\Application\PlanContactMails;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ContactRequests;
use App\Tests\Support\OperatorEdit;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The settings areas for the admin (R-32-22, R-33-20, R-95-18): `GET/PUT /api/admin/settings/<area>` for `ROLE_ADMIN`
 * only; a stored area reaches `/api/site` and the contact chain on the next request, a refusal stores nothing.
 */
final class SettingsAdminTest extends ApiTestCase
{
    use ContactRequests {
        ContactRequests::client as private contactClient;
    }
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    private const array AREAS = ['identity', 'security', 'content'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private string $adminId = '';

    /** @return iterable<string, array{string, array<string, mixed>}> */
    public static function validPatches(): iterable
    {
        foreach (self::patches() as $area => [$url, $change]) {
            yield $area => [$url, $change];
        }
    }

    /** @return iterable<string, array{string, array<string, mixed>, array<string, mixed>}> */
    public static function patches(): iterable
    {
        foreach ([
            'identity'        => [['siteName' => 'New name'], ['siteName' => 'Lost', 'locales' => []]],
            'content'         => [['contact' => ['confirmation' => true]], ['contact' => ['confirmation' => false, 'notifyOperator' => 7]]],
            'website'         => [['siteName' => 'New name'], ['siteName' => 'Lost', 'locales' => []]],
            'design'          => [['theme' => ['seeds' => ['primary' => '#123456']]], ['theme' => ['fontPreset' => 'system', 'seeds' => ['secondary' => 'bad']]]],
            'legal'           => [['legal' => ['retentionDays' => 19]], ['legal' => ['retentionDays' => 20, 'terms' => 7]]],
            'form-protection' => [['antispam' => ['budgets' => ['queueMax' => 70]]], ['antispam' => ['challenge' => 'bad', 'spamWords' => ['lost']]]],
            'security'        => [['rememberDays' => 16], ['rememberDays' => 17, 'usage' => ['retentionDays' => -1]]],
        ] as $area => [$change, $invalid]) {
            yield $area => ['/api/admin/settings/' . $area, $change, $invalid];
        }
    }

    /** @param array<string, mixed> $change */
    #[DataProvider('validPatches')]
    public function testPatchPreservesOmittedMembers(string $url, array $change): void
    {
        $client = $this->signedIn(Profile::Admin);
        $expected = array_replace_recursive($client->request('GET', $url)->toArray(), $change);
        self::assertSame($expected, $this->send($client, 'PATCH', $url, $change)->toArray());
        self::assertSame($expected, $client->request('GET', $url)->toArray());
    }

    /**
     * @param array<string, mixed> $change
     * @param array<string, mixed> $invalid
     */
    #[DataProvider('patches')]
    public function testInvalidPatchIsAtomic(string $url, array $change, array $invalid): void
    {
        $client = $this->signedIn(Profile::Admin);
        $expected = array_replace_recursive($client->request('GET', $url)->toArray(), $change);
        self::assertSame($expected, $this->send($client, 'PATCH', $url, $change)->toArray());
        self::assertSame(422, $this->send($client, 'PATCH', $url, $invalid)->getStatusCode());
        self::assertSame($expected, $client->request('GET', $url)->toArray());
    }

    /** @param array<string, mixed> $change */
    #[DataProvider('validPatches')]
    public function testPatchRequiresWritePermission(string $url, array $change): void
    {
        $client = $this->signedIn(Profile::Admin);
        self::signInAs($client, self::staff('patch-editor@example.invalid', profiles: [Profile::Editorial]));
        self::assertSame(403, $this->send($client, 'PATCH', $url, $change)->getStatusCode());
    }

    public function testShareImageSaveClearOmissionAndInvalidReferencesAreAtomic(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $id = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
        $asset = new \App\Core\Media\Domain\MediaAsset($id, str_repeat('b', 64));
        $asset->key = 'logo';
        $asset->filename = 'PRIVATE-SHARE-CANARY.png';
        $asset->alt = ['en' => 'Public studio', 'de' => 'Öffentliches Studio'];
        $asset->addVariant(1600, 900, 100);
        $asset->markReady();
        $em->persist($asset);
        $em->flush();
        $path = '/api/admin/settings/identity';
        $identity = $client->request('GET', $path)->toArray();
        self::assertNull($identity['defaultShareImage']);
        $identity['defaultShareImage'] = 'logo';
        $before = $this->connection()->fetchAssociative('SELECT * FROM settings');

        $invalid = $this->send($client, 'PUT', $path, $identity);
        self::assertSame(422, $invalid->getStatusCode(), 'A ready but unreleased image is private.');
        self::assertSame([['field' => 'defaultShareImage', 'code' => 'invalid']], $invalid->toArray(false)['violations']);
        self::assertSame($before, $this->connection()->fetchAssociative('SELECT * FROM settings'));

        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(\App\Core\Media\Domain\MediaAsset::class, $id);
        self::assertInstanceOf(\App\Core\Media\Domain\MediaAsset::class, $asset);
        $asset->decideRelease([['name' => 'w1600', 'mime' => 'image/webp', 'width' => 1600, 'height' => 600, 'bytes' => 100, 'checksum' => str_repeat('c', 64)]], []);
        $em->flush();
        self::assertSame(422, $this->send($client, 'PUT', $path, $identity)->getStatusCode(), 'Both rendition dimensions are required.');
        self::assertSame($before, $this->connection()->fetchAssociative('SELECT * FROM settings'));
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(\App\Core\Media\Domain\MediaAsset::class, $id);
        self::assertInstanceOf(\App\Core\Media\Domain\MediaAsset::class, $asset);
        $asset->decideRelease([['name' => 'w1600', 'mime' => 'image/webp', 'width' => 1600, 'height' => 900, 'bytes' => 100, 'checksum' => str_repeat('c', 64)]], []);
        $em->flush();
        $saved = $this->send($client, 'PUT', $path, $identity);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame('logo', $client->request('GET', $path)->toArray()['defaultShareImage']);
        $public = $client->request('GET', '/api/site');
        self::assertSame('logo', $public->toArray()['defaultShareImage']);
        self::assertStringNotContainsString('PRIVATE-SHARE-CANARY', $public->getContent());
        $reference = $client->request('GET', '/api/media/by-key/logo?locale=de');
        self::assertSame('Öffentliches Studio', $reference->toArray()['alt']);
        self::assertSame('/media/' . $id . '/v1-' . str_repeat('b', 64) . '/1600.webp', $reference->toArray()['variants'][0]['url']);
        self::assertStringNotContainsString('PRIVATE-SHARE-CANARY', $reference->getContent());
        self::assertStringNotContainsString('original', $reference->getContent());
        $usages = self::getContainer()->get(\App\Core\Media\Infrastructure\SettingsMediaUsages::class);
        self::assertSame('site_settings', $usages->usages($id, false)[0]['type']);
        $version = $client->request('GET', '/api/admin/media/' . $id)->toArray()['version'];
        $media = '/api/admin/media/' . $id;
        $original = $client->request('GET', $media)->toArray();
        $settings = $this->connection()->fetchAssociative('SELECT * FROM settings');
        $usage = $client->request('GET', $media . '/usages')->toArray();

        foreach (['renamed', null] as $key) {
            $conflict = $this->send($client, 'PATCH', $media, ['version' => $version, 'key' => $key, 'title' => ['en' => 'Must not change']]);
            self::assertSame(409, $conflict->getStatusCode());
            self::assertSame('in_use', $conflict->toArray(false)['code']);
            self::assertSame($usage['items'], $conflict->toArray(false)['items']);
            self::assertSame($original, $client->request('GET', $media)->toArray());
            self::assertSame($settings, $this->connection()->fetchAssociative('SELECT * FROM settings'));
            self::assertSame($usage, $client->request('GET', $media . '/usages')->toArray());
            self::assertSame('logo', $client->request('GET', '/api/site')->toArray()['defaultShareImage']);
            self::assertSame($reference->toArray(), $client->request('GET', '/api/media/by-key/logo?locale=de')->toArray());
        }
        $blocked = $this->send($client, 'POST', '/api/admin/media/' . $id . '/trash', ['version' => $version]);
        self::assertSame(409, $blocked->getStatusCode());
        self::assertSame('in_use', $blocked->toArray(false)['code']);
        self::assertFalse((bool) $this->connection()->fetchOne('SELECT trashed FROM media_asset WHERE id = ?', [$id]));
        self::signInAs($client, self::staff('share-editor@example.invalid', profiles: [Profile::Editorial]));
        self::assertSame([], $usages->usages($id));
        self::assertNotEmpty($usages->usages($id, false), 'Hidden references still protect the asset.');
        $hidden = $this->send($client, 'PATCH', $media, ['version' => $version, 'key' => null]);
        self::assertSame(409, $hidden->getStatusCode());
        self::assertSame([], $hidden->toArray(false)['items']);
        self::assertStringNotContainsString('site_settings', $hidden->getContent(false));
        self::assertStringNotContainsString('/admin/settings/identity', $hidden->getContent(false));
        self::signInAs($client, $this->adminId);

        unset($identity['defaultShareImage']);
        self::assertSame(200, $this->send($client, 'PUT', $path, $identity)->getStatusCode());
        self::assertSame('logo', $client->request('GET', $path)->toArray()['defaultShareImage']);
        $before = $this->connection()->fetchAssociative('SELECT * FROM settings');

        foreach (['undeclared', 'https://foreign.invalid/image.webp', '../private', str_repeat('x', 101), 7, false] as $key) {
            $identity['defaultShareImage'] = $key;
            $identity['siteName'] = 'Must not be stored';
            self::assertSame(422, $this->send($client, 'PUT', $path, $identity)->getStatusCode());
            self::assertSame($before, $this->connection()->fetchAssociative('SELECT * FROM settings'));
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(\App\Core\Media\Domain\MediaAsset::class, $id);
        self::assertInstanceOf(\App\Core\Media\Domain\MediaAsset::class, $asset);
        $asset->decideRelease(null, []);
        $em->flush();
        self::assertSame([], $client->request('GET', '/api/media/by-key/logo')->toArray()['variants']);
        $identity['defaultShareImage'] = null;
        self::assertSame(200, $this->send($client, 'PUT', $path, $identity)->getStatusCode());
        self::assertNull($client->request('GET', $path)->toArray()['defaultShareImage']);
        self::assertSame([], $usages->usages($id, false));
    }

    public function testCookieNoticeAndCommentPreferencesSaveTogetherAndPreserveOmittedGroups(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $path = '/api/admin/settings/content';
        $content = $client->request('GET', $path)->toArray();
        unset($content['legal']['termsAvailable']);
        $notice = ['enabled' => true, 'texts' => ['en' => 'Storage choices']];
        $comments = ['defaultOpen' => false, 'customersOnly' => true, 'notifyOperator' => false];
        $content['cookieNotice'] = $notice;
        $content['comments'] = $comments;

        $saved = $this->send($client, 'PUT', $path, $content);
        self::assertSame(200, $saved->getStatusCode());
        self::assertSame($comments, $saved->toArray()['comments']);
        self::assertSame($notice, array_intersect_key($saved->toArray()['cookieNotice'], $notice));

        unset($content['cookieNotice'], $content['comments']);
        $content['contact']['confirmation'] = true;
        self::assertSame(200, $this->send($client, 'PUT', $path, $content)->getStatusCode());
        $stored = $client->request('GET', $path)->toArray();
        self::assertTrue($stored['contact']['confirmation']);
        self::assertSame($comments, $stored['comments']);
        self::assertSame($notice, array_intersect_key($stored['cookieNotice'], $notice));
    }

    public function testBlogViewIsValidatedPreservedAndPublicWithRevalidation(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $path = '/api/admin/settings/content';
        $content = $client->request('GET', $path)->toArray();
        self::assertSame(['view' => 'grid'], $content['blog']);
        unset($content['legal']['termsAvailable']);
        $before = $client->request('GET', '/api/site');
        $etag = $before->getHeaders()['etag'][0];
        $content['blog']['view'] = 'list';
        $saved = $this->send($client, 'PUT', $path, $content);
        self::assertSame(200, $saved->getStatusCode());
        self::assertSame(['view' => 'list'], $saved->toArray()['blog']);
        $public = $client->request('GET', '/api/site', ['headers' => ['If-None-Match' => $etag]]);
        self::assertSame(200, $public->getStatusCode());
        self::assertSame(['view' => 'list', 'origin' => 'http://localhost', 'paths' => []], $public->toArray()['blog']);
        self::assertNotSame($etag, $public->getHeaders()['etag'][0]);

        foreach (['cards', '', null, true, 1] as $invalid) {
            $content['blog']['view'] = $invalid;
            $refused = $this->send($client, 'PUT', $path, $content);
            self::assertSame(422, $refused->getStatusCode());
            self::assertContains(['field' => 'blog.view', 'code' => 'invalid'], $refused->toArray(false)['violations']);
            self::assertSame(['view' => 'list'], $client->request('GET', $path)->toArray()['blog']);
        }
        unset($content['blog']);
        self::assertSame(200, $this->send($client, 'PUT', $path, $content)->getStatusCode());
        self::assertSame(['view' => 'list'], $client->request('GET', $path)->toArray()['blog'], 'An older content form must preserve the preference.');
    }

    public function testTheAdminReadsEveryAreaWithoutStoreAndOthersGetNothing(): void
    {
        $client = $this->signedIn(Profile::Admin);

        $read = array_map(fn (string $area): ResponseInterface => $client->request('GET', '/api/admin/settings/' . $area), self::AREAS);

        foreach ($read as $response) {
            self::assertSame(200, $response->getStatusCode());
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0] ?? '');
        }
        self::assertSame(['siteName' => 'Basic Demo', 'defaultLocale' => 'en', 'locales' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], 'theme' => ['seeds' => ['primary' => null, 'secondary' => null, 'tertiary' => null], 'fontPreset' => null], 'accountHeaderLink' => true, 'defaultShareImage' => null], $read[0]->toArray());
        $security = [
            'antispam' => [
                'challenge' => 'off',
                'spamWords' => [],
                'budgets'   => ['intakePerHour' => 50, 'queueMax' => 250, 'mailsPerHour' => 25],
            ],
            'rememberDays' => 14,
        ];
        self::assertSame($security, array_diff_key($read[1]->toArray(), array_flip(['usage', 'usagePrivacy'])));
        self::assertSame([
            'contact'      => ['confirmation' => false, 'notifyOperator' => true],
            'legal'        => ['terms' => false, 'showTemplateNotice' => true, 'retentionDays' => 30, 'termsAvailable' => true],
            'blog'         => ['view' => 'grid'],
            'cookieNotice' => [
                'enabled'       => false,
                'texts'         => [],
                'customPrivacy' => true,
                'locales'       => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'],
            ],
            'comments' => ['defaultOpen' => true, 'customersOnly' => false, 'notifyOperator' => true],
        ], $read[2]->toArray());

        foreach ([Profile::Editorial, Profile::Contact] as $profile) {
            $other = $this->signedIn($profile, $profile->name . '@example.org');

            foreach (self::AREAS as $area) {
                foreach (['GET', 'PUT'] as $method) {
                    $refused = $this->send($other, $method, '/api/admin/settings/' . $area, []);
                    self::assertSame([403, self::FORBIDDEN], [$refused->getStatusCode(), $refused->getContent(false)], $profile->name . ' ' . $method . ' ' . $area);
                }
            }
        }
        $anonymous = $this->client();

        foreach (self::AREAS as $area) {
            self::assertSame(401, $anonymous->request('GET', '/api/admin/settings/' . $area)->getStatusCode());
        }
    }

    public function testASavedIdentityReachesTheSiteAndChangesItsEtag(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $before = $client->request('GET', '/api/site');
        $identity = ['siteName' => '  Acme Studio ', 'defaultLocale' => 'de', 'locales' => ['de', 'en', 'de'], 'theme' => ['seeds' => ['primary' => '#0B5FFF', 'secondary' => null, 'tertiary' => '#4f46e5'], 'fontPreset' => 'serif'], 'accountHeaderLink' => false];

        $saved = $this->send($client, 'PUT', '/api/admin/settings/identity', $identity);

        // The client resets the log handler with the next request: read it first.
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $changed = array_values(array_filter($logs->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'settings_changed' === ($record->context['event'] ?? null)));
        self::assertSame([['event' => 'settings_changed', 'result' => 'success', 'area' => 'identity', 'actorId' => $this->adminId]], array_map(static fn (\Monolog\LogRecord $record): array => $record->context, $changed));
        $stored = ['siteName' => 'Acme Studio', 'defaultLocale' => 'de', 'locales' => ['de', 'en'], 'theme' => ['seeds' => ['primary' => '#0b5fff', 'secondary' => null, 'tertiary' => '#4f46e5'], 'fontPreset' => 'serif'], 'accountHeaderLink' => false, 'defaultShareImage' => null];
        self::assertSame([200, $stored], [$saved->getStatusCode(), $saved->toArray()]);
        self::assertStringContainsString('no-store', $saved->getHeaders()['cache-control'][0] ?? '');
        $after = $client->request('GET', '/api/site');
        self::assertSame(['siteName' => 'Acme Studio', 'defaultLocale' => 'de', 'locales' => ['de', 'en'], 'theme' => $stored['theme']], array_intersect_key($after->toArray(), array_flip(['siteName', 'defaultLocale', 'locales', 'theme'])));
        self::assertSame(['headerLink' => false, 'registration' => 'invitation'], $after->toArray()['account'], 'The stored switch is public as `account.headerLink`.');
        self::assertNotSame($before->getHeaders()['etag'][0], $after->getHeaders()['etag'][0]);
        self::assertSame(['challenge' => 'off', 'spamWords' => [], 'budgets' => ['intakePerHour' => 50, 'queueMax' => 250, 'mailsPerHour' => 25]], $client->request('GET', '/api/admin/settings/security')->toArray()['antispam'], 'Other areas keep their values.');

    }

    public function testAPutWithoutTheAccountLinkKeepsTheStoredValue(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $identity = $client->request('GET', '/api/admin/settings/identity')->toArray();
        self::assertSame(200, $this->send($client, 'PUT', '/api/admin/settings/identity', ['accountHeaderLink' => false] + $identity)->getStatusCode());
        unset($identity['accountHeaderLink']);

        $saved = $this->send($client, 'PUT', '/api/admin/settings/identity', ['siteName' => 'Older client'] + $identity);

        self::assertSame([200, 'Older client', false], [$saved->getStatusCode(), $saved->toArray()['siteName'], $saved->toArray()['accountHeaderLink']]);
        self::assertSame(['headerLink' => false, 'registration' => 'invitation'], $client->request('GET', '/api/site')->toArray()['account']);
    }

    /**
     * @param array<string, mixed>                          $body
     * @param list<array{field: string, code: string}>|null $violations
     */
    #[DataProvider('refusals')]
    public function testABadAreaIsRefusedWithViolationsAndNothingIsStored(string $area, array $body, ?array $violations): void
    {
        $client = $this->signedIn(Profile::Admin);
        $stored = $client->request('GET', '/api/admin/settings/' . $area)->toArray();
        $payload = $body + $stored;
        unset($payload['usagePrivacy']);

        $refused = $this->send($client, 'PUT', '/api/admin/settings/' . $area, $payload);

        self::assertSame(422, $refused->getStatusCode(), $refused->getContent(false));
        self::assertSame(null === $violations ? 'invalid_request' : 'validation', $refused->toArray(false)['code'] ?? null);
        self::assertSame($violations, $refused->toArray(false)['violations'] ?? null);
        self::assertStringNotContainsString('canary', $refused->getContent(false), 'No value is echoed.');
        self::assertSame($stored, $client->request('GET', '/api/admin/settings/' . $area)->toArray(), 'Nothing stored.');
    }

    /** @return iterable<string, array{string, array<string, mixed>, list<array{field: string, code: string}>|null}> */
    public static function refusals(): iterable
    {
        $theme = ['seeds' => ['primary' => null, 'secondary' => null, 'tertiary' => null], 'fontPreset' => null];

        yield 'locales without the default' => ['identity', ['defaultLocale' => 'de', 'locales' => ['en', 'fr']], [['field' => 'locales', 'code' => 'invalid']]];

        yield 'locale outside the seven' => ['identity', ['locales' => ['en', 'canary-xx']], [['field' => 'locales', 'code' => 'invalid']]];

        yield 'unknown default locale' => ['identity', ['defaultLocale' => 'sv'], [['field' => 'defaultLocale', 'code' => 'invalid']]];

        yield 'seed not #rrggbb and unknown font' => ['identity', ['theme' => ['seeds' => ['primary' => 'canary-red'] + $theme['seeds'], 'fontPreset' => 'comic']], [['field' => 'theme.seeds.primary', 'code' => 'invalid'], ['field' => 'theme.fontPreset', 'code' => 'invalid']]];

        yield 'seed with a trailing line break' => ['identity', ['theme' => ['seeds' => ['secondary' => "#abcdef\n"] + $theme['seeds'], 'fontPreset' => null]], [['field' => 'theme.seeds.secondary', 'code' => 'invalid']]];

        yield 'blank site name' => ['identity', ['siteName' => ' '], [['field' => 'siteName', 'code' => 'required']]];

        yield 'long site name' => ['identity', ['siteName' => str_repeat('n', 101)], [['field' => 'siteName', 'code' => 'too_long']]];

        yield 'site name with a line break' => ['identity', ['siteName' => "Acme\r\nBcc: canary"], [['field' => 'siteName', 'code' => 'invalid']]];

        yield 'theme not an object' => ['identity', ['theme' => 'canary'], [['field' => 'theme', 'code' => 'invalid']]];

        yield 'account link not a boolean' => ['identity', ['accountHeaderLink' => 'canary-yes'], [['field' => 'accountHeaderLink', 'code' => 'invalid']]];

        yield 'account link a number' => ['identity', ['accountHeaderLink' => 0], [['field' => 'accountHeaderLink', 'code' => 'invalid']]];

        yield 'account link null' => ['identity', ['accountHeaderLink' => null], [['field' => 'accountHeaderLink', 'code' => 'invalid']]];

        yield 'unknown challenge and budgets' => ['security', ['antispam' => ['challenge' => 'captcha', 'spamWords' => [], 'budgets' => ['intakePerHour' => 0, 'queueMax' => '250', 'mailsPerHour' => 1_000_001]]], [['field' => 'antispam.challenge', 'code' => 'invalid'], ['field' => 'antispam.budgets.intakePerHour', 'code' => 'invalid'], ['field' => 'antispam.budgets.queueMax', 'code' => 'invalid'], ['field' => 'antispam.budgets.mailsPerHour', 'code' => 'invalid']]];

        yield 'spam words blank, long and duplicate' => ['security', ['antispam' => ['challenge' => 'off', 'spamWords' => ['ok', ' ', str_repeat('w', 101), 'OK '], 'budgets' => ['intakePerHour' => 1, 'queueMax' => 1, 'mailsPerHour' => 1]]], [['field' => 'antispam.spamWords.1', 'code' => 'required'], ['field' => 'antispam.spamWords.2', 'code' => 'too_long'], ['field' => 'antispam.spamWords.3', 'code' => 'invalid']]];

        yield 'spam words that are no text' => ['security', ['antispam' => ['challenge' => 'off', 'spamWords' => [[], ['canary' => 1], 7], 'budgets' => ['intakePerHour' => 1, 'queueMax' => 1, 'mailsPerHour' => 1]]], [['field' => 'antispam.spamWords.0', 'code' => 'invalid'], ['field' => 'antispam.spamWords.1', 'code' => 'invalid'], ['field' => 'antispam.spamWords.2', 'code' => 'invalid']]];

        yield 'missing budgets' => ['security', ['antispam' => ['challenge' => 'off', 'spamWords' => []]], [['field' => 'antispam.budgets.intakePerHour', 'code' => 'required'], ['field' => 'antispam.budgets.queueMax', 'code' => 'required'], ['field' => 'antispam.budgets.mailsPerHour', 'code' => 'required']]];

        yield 'switch not a boolean and retention zero' => ['content', ['contact' => ['confirmation' => 'yes', 'notifyOperator' => true], 'legal' => ['terms' => false, 'showTemplateNotice' => true, 'retentionDays' => 0]], [['field' => 'contact.confirmation', 'code' => 'invalid'], ['field' => 'legal.retentionDays', 'code' => 'invalid']]];

        yield 'identity carrying a security field' => ['identity', ['antispam' => ['challenge' => 'all']], null];

        yield 'content carrying the contact retention' => ['content', ['contact' => ['confirmation' => true, 'notifyOperator' => true, 'retentionDays' => 1], 'legal' => ['terms' => false, 'showTemplateNotice' => true, 'retentionDays' => 30]], null];

        yield 'content carrying the read-only terms availability' => ['content', ['legal' => ['terms' => false, 'showTemplateNotice' => true, 'retentionDays' => 30, 'termsAvailable' => true]], null];

        yield 'dotted member name' => ['identity', ['theme' => ['seeds.primary' => '#000000', 'seeds' => $theme['seeds'], 'fontPreset' => null]], null];

        yield 'security carrying the site name' => ['security', ['siteName' => 'canary'], null];
    }

    public function testBadBodiesAreRefusedBeforeTheCheck(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $url = '/api/admin/settings/content';

        foreach (['[]' => 400, '{"contact":' => 400, '"x"' => 400, '{"legal":"' . str_repeat('x', 32768) . '"}' => 413] as $body => $status) {
            $response = $client->request('PUT', $url, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => $body]);
            self::assertSame($status, $response->getStatusCode(), substr($body, 0, 20));
        }
        self::assertSame(403, $client->request('PUT', $url, ['headers' => ['Origin' => 'https://evil.example', 'Content-Type' => 'application/json'], 'body' => '{}'])->getStatusCode());
    }

    public function testNewSpamWordsAndTheConfirmationSwitchApplyToTheNextContactRequest(): void
    {
        $client = $this->signedIn(Profile::Admin);
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $operator = $em->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $operator);
        OperatorEdit::apply($operator, contactRecipients: ['office@example.org']);
        $em->flush();

        $security = ['antispam' => ['challenge' => 'off', 'spamWords' => ['cheap pills'], 'budgets' => ['intakePerHour' => 40, 'queueMax' => 100, 'mailsPerHour' => 10]]];
        self::assertSame(200, ($saved = $this->send($client, 'PUT', '/api/admin/settings/security', $security))->getStatusCode());
        self::assertSame([...$security, 'rememberDays' => 14], array_diff_key($saved->toArray(), array_flip(['usage', 'usagePrivacy'])));
        $content = ['contact' => ['confirmation' => true, 'notifyOperator' => true], 'legal' => ['terms' => false, 'showTemplateNotice' => true, 'retentionDays' => 30]];
        self::assertSame(200, $this->send($client, 'PUT', '/api/admin/settings/content', $content)->getStatusCode());

        $this->post($client, $this->payload($this->token(), ['message' => 'Buy Cheap Pills today, the best offer in town.']));
        $this->post($client, $this->payload($this->token(), ['email' => 'second@example.org']));

        self::assertSame(['spam', 'new'], array_column($this->rows(), 'status'));
        self::assertSame(1, $this->confirmations(), 'The confirmation is planned for the accepted request only.');

        $content['contact']['confirmation'] = false;
        self::assertSame(200, $this->send($client, 'PUT', '/api/admin/settings/content', $content)->getStatusCode());
        $this->post($client, $this->payload($this->token(), ['email' => 'third@example.org']));
        self::assertSame(1, $this->confirmations(), 'Switched off, the next request plans no confirmation.');
    }

    public function testTheTermsSwitchReachesTheSiteAndTheTermsPageOnTheNextRequest(): void
    {
        $client = $this->signedIn(Profile::Admin);
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $content = ['contact' => ['confirmation' => false, 'notifyOperator' => true], 'legal' => ['terms' => true, 'showTemplateNotice' => true, 'retentionDays' => 30]];
        $before = $client->request('GET', '/api/site');

        $saved = $this->send($client, 'PUT', '/api/admin/settings/content', $content);

        self::assertSame([200, ['terms' => true, 'showTemplateNotice' => true, 'retentionDays' => 30, 'termsAvailable' => true]], [$saved->getStatusCode(), $saved->toArray()['legal']]);
        $after = $client->request('GET', '/api/site');
        self::assertSame(['templateNotice' => true, 'terms' => true], $after->toArray()['legal']);
        self::assertNotSame($before->getHeaders()['etag'][0], $after->getHeaders()['etag'][0], 'A cache revalidating /api/site must get the new switch.');
        self::assertSame(200, $client->request('GET', '/api/legal/en/terms')->getStatusCode());

        $content['legal']['terms'] = false;
        self::assertSame(200, $this->send($client, 'PUT', '/api/admin/settings/content', $content)->getStatusCode());
        self::assertSame(['templateNotice' => true, 'terms' => false], $client->request('GET', '/api/site')->toArray()['legal']);
        self::assertSame(404, $client->request('GET', '/api/legal/en/terms')->getStatusCode());
    }

    public function testACacheHoldingTheSiteGetsTheNewTermsSwitchOnItsNextRequest(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $content = ['contact' => ['confirmation' => false, 'notifyOperator' => true], 'legal' => ['terms' => false, 'showTemplateNotice' => true, 'retentionDays' => 30]];
        // A cache warmed with the answer: it may keep it only with revalidation, never for a fixed time.
        $warm = $client->request('GET', '/api/site');
        $directives = array_map(trim(...), explode(',', $warm->getHeaders()['cache-control'][0]));
        sort($directives);
        self::assertSame(['no-cache', 'public'], $directives, 'A max-age would keep the old switch after a change (R-23-32, revised for #510).');
        $etag = $warm->getHeaders()['etag'][0];
        self::assertSame(304, $this->revalidate($client, $etag)->getStatusCode(), 'Unchanged, the revalidation costs a 304.');

        foreach ([true, false] as $terms) {
            $content['legal']['terms'] = $terms;
            self::assertSame(200, $this->send($client, 'PUT', '/api/admin/settings/content', $content)->getStatusCode());

            $next = $this->revalidate($client, $etag);

            self::assertSame([200, $terms], [$next->getStatusCode(), $next->toArray()['legal']['terms']], 'The next request after the switch gets the new value, not a 304.');
            $etag = $next->getHeaders()['etag'][0];
            self::assertSame(304, $this->revalidate($client, $etag)->getStatusCode());
        }
    }

    public function testWithoutATermsDocumentForTheDefaultLanguageTheSwitchCannotBeTurnedOn(): void
    {
        $client = $this->signedIn(Profile::Admin);
        // the fixture content has a terms page in en only
        $this->connection()->executeStatement("UPDATE settings SET default_locale = 'de'");
        $content = ['contact' => ['confirmation' => false, 'notifyOperator' => true], 'legal' => ['terms' => false, 'showTemplateNotice' => true, 'retentionDays' => 30]];

        self::assertFalse($client->request('GET', '/api/admin/settings/content')->toArray()['legal']['termsAvailable']);
        $content['legal']['terms'] = true;
        $refused = $this->send($client, 'PUT', '/api/admin/settings/content', $content);

        self::assertSame(422, $refused->getStatusCode());
        self::assertSame([['field' => 'legal.terms', 'code' => 'invalid']], $refused->toArray(false)['violations']);
        self::assertFalse($client->request('GET', '/api/admin/settings/content')->toArray()['legal']['terms'], 'Nothing is stored.');
        self::assertSame(['templateNotice' => true, 'terms' => false], $client->request('GET', '/api/site')->toArray()['legal']);

        // A switch that is already on stays on and can be switched off, so a lost document never locks the area.
        $this->connection()->executeStatement('UPDATE settings SET legal_terms = ?', [true], [\Doctrine\DBAL\ParameterType::BOOLEAN]);
        self::assertSame(200, $this->send($client, 'PUT', '/api/admin/settings/content', $content)->getStatusCode());
        $content['legal']['terms'] = false;
        $off = $this->send($client, 'PUT', '/api/admin/settings/content', $content);
        self::assertSame([200, false, false], [$off->getStatusCode(), $off->toArray()['legal']['terms'], $off->toArray()['legal']['termsAvailable']]);
    }

    /** A conditional request as a cache sends it to revalidate its copy. */
    private function revalidate(Client $client, string $etag): ResponseInterface
    {
        return $client->request('GET', '/api/site', ['headers' => ['If-None-Match' => $etag]]);
    }

    private function confirmations(): int
    {
        return (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE occasion = ?', [PlanContactMails::CONFIRMATION]);
    }

    private function signedIn(Profile $profile, string $email = 'erik@example.org'): Client
    {
        $client = $this->client();
        $id = self::staff($email, profiles: [$profile]);
        self::signInAs($client, $id);

        if (Profile::Admin === $profile) {
            $this->adminId = $id;
        }

        return $client;
    }

    private function client(): Client
    {
        $client = $this->contactClient();
        $client->disableReboot();
        $client->setDefaultOptions(['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();

        return $client;
    }

    /** @param array<mixed> $body */
    private function send(Client $client, string $method, string $url, array $body): ResponseInterface
    {
        unset($body['cookieNotice']['customPrivacy'], $body['cookieNotice']['locales']);

        return $client->request($method, $url, [
            'headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }
}
