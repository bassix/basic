<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Application\LegalRevisions;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\RepositoryContentKernel;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Cache\Adapter\AdapterInterface;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** The real setting, public policy, telemetry and legal template must change together on the next request. */
#[Group('critical')]
final class UsageSettingsTest extends ApiTestCase
{
    use StaffAccounts;

    private const string SETTINGS = '/api/admin/settings/security';
    private const string ORIGIN = 'http://localhost';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testLegacySecurityCannotDeactivateStatisticsBeforeTheFirstModuleChoice(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('legacy-usage-admin@example.org', profiles: [Profile::Admin]));
        $db = self::getContainer()->get(Connection::class);
        $db->update('settings', ['usage_enabled' => false], ['id' => 1], ['usage_enabled' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM module_state'));
        $area = $client->request('GET', self::SETTINGS)->toArray();
        self::assertTrue($area['usage']['enabled']);
        unset($area['usagePrivacy']);
        $before = $db->fetchAssociative('SELECT * FROM settings WHERE id = 1');
        $area['usage']['enabled'] = false;
        $answer = $this->save($client, [...$area, 'confirmUsage' => true]);
        self::assertSame(422, $answer->getStatusCode());
        self::assertContains(['field' => 'usage.enabled', 'code' => 'module_command_required'], $answer->toArray(false)['violations']);
        self::assertSame($before, $db->fetchAssociative('SELECT * FROM settings WHERE id = 1'));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM module_state'));
        self::assertTrue($client->request('GET', '/api/site')->toArray()['insights']['enabled']);
    }

    public function testBothTransitionsPrivacySignalsAndThePseudonymCounterKeepStoredNumbers(): void
    {
        $client = $this->client();
        $id = self::staff('usage-admin@example.org', profiles: [Profile::Admin]);
        self::signInAs($client, $id);
        $area = $client->request('GET', self::SETTINGS)->toArray();
        unset($area['usagePrivacy']);
        $this->switchStatistics($client, false);
        $area['usage'] = ['enabled' => false, 'retentionDays' => 400, 'respectPrivacySignals' => true];
        self::assertSame(200, $this->save($client, $area)->getStatusCode());
        $handler = self::getContainer()->get('monolog.handler.main');
        $records = array_filter(
            $handler->getRecords(),
            static fn (LogRecord $record): bool => 'settings_changed' === ($record->context['event'] ?? null),
        );
        $actors = array_map(static fn (LogRecord $record): string => $record->context['actorId'], $records);
        self::assertSame([$id], array_values(array_unique($actors)));
        $before = $client->request('GET', '/api/site');
        self::assertSame(['enabled' => false, 'respectPrivacySignals' => true], $before->toArray()['insights']);
        self::assertNotContains('statistics', $before->toArray()['modules']);
        self::assertSame(404, $this->visit($client)->getStatusCode());
        $area['usage']['enabled'] = true;
        $unchanged = $client->request('GET', self::SETTINGS)->toArray();

        foreach ([[], ['confirmed' => false], ['confirmed' => null], ['confirmed' => 'true'], ['confirmPrivacy' => true]] as $acknowledgement) {
            $answer = $client->request('PUT', '/api/admin/modules/statistics', [
                'headers' => ['Origin' => self::ORIGIN], 'json' => ['active' => true, ...$acknowledgement],
            ]);
            self::assertSame(422, $answer->getStatusCode());
            self::assertContains(['field' => 'confirmed', 'code' => 'confirmation_required'], $answer->toArray(false)['violations']);
            self::assertSame($unchanged, $client->request('GET', self::SETTINGS)->toArray());
            self::assertSame(404, $this->visit($client)->getStatusCode());
        }
        $forged = $this->save($client, [...$area, 'confirmUsage' => true]);
        self::assertSame(422, $forged->getStatusCode());
        self::assertContains(['field' => 'usage.enabled', 'code' => 'module_command_required'], $forged->toArray(false)['violations']);
        self::assertSame($unchanged, $client->request('GET', self::SETTINGS)->toArray());
        $this->switchStatistics($client, true);
        $handler = self::getContainer()->get('monolog.handler.main');
        $records = array_filter(
            $handler->getRecords(),
            static fn (LogRecord $record): bool => 'module_state_changed' === ($record->context['event'] ?? null) && 'statistics' === ($record->context['module'] ?? null) && true === ($record->context['active'] ?? null),
        );
        self::assertCount(1, $records);
        $actors = array_map(static fn (LogRecord $record): string => $record->context['actor'], $records);
        self::assertSame([$id], array_values(array_unique($actors)));
        self::assertSame(['event' => 'module_state_changed', 'module' => 'statistics', 'active' => true, 'actor' => $id], array_first($records)?->context);
        $after = $client->request('GET', '/api/site', ['headers' => ['If-None-Match' => $before->getHeaders()['etag'][0]]]);
        self::assertSame(200, $after->getStatusCode());
        self::assertTrue($after->toArray()['insights']['enabled']);
        self::assertContains('statistics', $after->toArray()['modules']);

        foreach ([202, 202] as $status) {
            self::assertSame($status, $this->visit($client)->getStatusCode());
        }
        self::assertSame(202, $this->visit($client, ['Sec-GPC' => '1'])->getStatusCode());
        self::assertSame(202, $this->visit($client, ['DNT' => '1'])->getStatusCode());
        self::assertSame(2, $this->hits('views'));
        self::assertSame(1, $this->hits('visitors'));
        $area['usage']['respectPrivacySignals'] = false;
        $unchanged = $client->request('GET', self::SETTINGS)->toArray();
        $answer = $this->save($client, [...$area, 'confirmUsage' => true]);
        self::assertSame(422, $answer->getStatusCode());
        self::assertContains(
            ['field' => 'confirmPrivacySignals', 'code' => 'confirmation_required'],
            $answer->toArray(false)['violations'],
        );
        self::assertSame($unchanged, $client->request('GET', self::SETTINGS)->toArray());

        foreach ([false, null, 'true'] as $invalid) {
            $answer = $this->save($client, [...$area, 'confirmPrivacySignals' => $invalid]);
            self::assertSame(422, $answer->getStatusCode());
            self::assertSame('confirmPrivacySignals', $answer->toArray(false)['violations'][0]['field']);
            self::assertSame($unchanged, $client->request('GET', self::SETTINGS)->toArray());
        }
        self::assertSame(202, $this->visit($client, ['DNT' => '1'])->getStatusCode());
        self::assertSame(2, $this->hits('views'));
        $area['confirmPrivacySignals'] = true;
        self::assertSame(200, $this->save($client, $area)->getStatusCode());
        unset($area['confirmPrivacySignals']);
        self::assertFalse($client->request('GET', '/api/site')->toArray()['insights']['respectPrivacySignals']);
        self::assertSame(202, $this->visit($client, ['Sec-GPC' => '1'])->getStatusCode());
        self::assertSame(202, $this->visit($client, ['DNT' => '1'])->getStatusCode());
        self::assertSame(4, $this->hits('views'));
        self::assertSame(1, $this->hits('visitors'));
        $this->switchStatistics($client, false);
        self::assertSame(404, $this->visit($client, ['DNT' => '1'])->getStatusCode());
        self::assertSame(4, $this->hits('views'));
        self::assertSame(404, $client->request('GET', '/api/admin/insights/summary')->getStatusCode());
    }

    public function testSavedOffOverridesAnEnabledBuildOutAndRejectsAnOpenTabsCachedPolicy(): void
    {
        $client = $this->client();
        self::assertTrue(self::getContainer()->get(\App\Core\Shared\Application\ModuleGate::class)->isActive('statistics'));
        self::signInAs($client, self::staff('build-out-admin@example.org', profiles: [Profile::Admin]));
        $area = $client->request('GET', self::SETTINGS)->toArray();
        unset($area['usagePrivacy']);
        $cachedSite = $client->request('GET', '/api/site')->toArray();
        self::assertSame(202, $this->visit($client)->getStatusCode());
        $views = $this->hits('views');
        $visitors = $this->hits('visitors');

        $this->switchStatistics($client, false);
        self::assertTrue($cachedSite['insights']['enabled']);
        self::assertSame(404, $this->visit($client)->getStatusCode());
        self::assertSame($views, $this->hits('views'));
        self::assertSame($visitors, $this->hits('visitors'));
        self::assertFalse($client->request('GET', '/api/site')->toArray()['insights']['enabled']);
        self::assertFalse($client->request('GET', self::SETTINGS)->toArray()['usage']['enabled']);
    }

    public function testPrivacySectionFollowsTheSwitchInAllSevenLanguages(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('legal-admin@example.org', profiles: [Profile::Admin]));
        $area = $client->request('GET', self::SETTINGS)->toArray();
        self::assertFalse($area['usagePrivacy']['ownText']);
        self::assertCount(7, $area['usagePrivacy']['templates']);
        unset($area['usagePrivacy']);

        foreach ([false, true, false] as $enabled) {
            $this->switchStatistics($client, $enabled);
            $area['usage'] = ['enabled' => $enabled, 'retentionDays' => 125, 'respectPrivacySignals' => true];
            $area['confirmUsage'] = $enabled;
            self::assertSame(200, $this->save($client, $area)->getStatusCode());

            foreach (Settings::LOCALES as $locale) {
                $body = $client->request('GET', '/api/legal/' . $locale . '/privacy')->toArray()['bodyHtml'];
                self::assertSame($enabled, str_contains($body, 'Global Privacy Control'), $locale);

                if ($enabled) {
                    self::assertStringContainsString('125', $body);
                    self::assertStringNotContainsString('400', $body);
                }
            }
        }
    }

    public function testInvalidValuesAndOtherRolesCannotChangeUsage(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('validation-admin@example.org', profiles: [Profile::Admin]));
        $area = $client->request('GET', self::SETTINGS)->toArray();
        unset($area['usagePrivacy']);

        foreach ([0, 3651, '400', 1.5] as $invalid) {
            $bad = $area;
            $bad['usage']['retentionDays'] = $invalid;
            $answer = $this->save($client, $bad);
            self::assertSame(422, $answer->getStatusCode());
            self::assertContains(['field' => 'usage.retentionDays', 'code' => 'invalid'], $answer->toArray(false)['violations']);
            self::assertSame($area['usage'], $client->request('GET', self::SETTINGS)->toArray()['usage']);
        }

        foreach ([Profile::Editorial, Profile::Contact] as $role) {
            self::signInAs($client, self::staff($role->value . '@example.org', profiles: [$role]));
            self::assertSame(403, $client->request('GET', self::SETTINGS)->getStatusCode());
            self::assertSame(403, $this->save($client, $area)->getStatusCode());
        }
    }

    public function testAPublishedOwnPrivacyPolicyIsUnchangedAndFlaggedForTheAdministrator(): void
    {
        $client = $this->client();
        $id = self::staff('own-policy@example.org', profiles: [Profile::Admin]);
        self::signInAs($client, $id);
        $at = new \DateTimeImmutable('2031-03-04T10:00:00Z');
        $revisions = self::getContainer()->get(LegalRevisions::class);
        $draft = $revisions->addDraft('privacy', 'en', 'Our privacy policy', 'Our individually reviewed text.', $id, $at);
        $revisions->publish($draft->id, $draft->lockVersion, $at);
        $area = $client->request('GET', self::SETTINGS)->toArray();
        self::assertTrue($area['usagePrivacy']['ownText']);
        $content = $client->request('GET', '/api/admin/settings/content')->toArray();
        self::assertSame($area['usagePrivacy']['ownText'], $content['cookieNotice']['customPrivacy']);
        unset($area['usagePrivacy']);

        foreach ([true, false] as $enabled) {
            $this->switchStatistics($client, $enabled);
            $area['usage']['enabled'] = $enabled;
            $area['confirmUsage'] = $enabled;
            self::assertSame(200, $this->save($client, $area)->getStatusCode());
            $policy = $client->request('GET', '/api/legal/en/privacy')->toArray();
            self::assertSame('Our privacy policy', $policy['title']);
            self::assertSame("<p>Our individually reviewed text.</p>\n", $policy['bodyHtml']);
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new RepositoryContentKernel('test', true, starterTemplates: true);
    }

    private function switchStatistics(Client $client, bool $active): void
    {
        $response = $client->request('PUT', '/api/admin/modules/statistics', [
            'headers' => ['Origin' => self::ORIGIN], 'json' => ['active' => $active, 'confirmed' => true],
        ]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
    }

    /** @param array<string, mixed> $area */
    private function save(Client $client, array $area): ResponseInterface
    {
        return $client->request('PUT', self::SETTINGS, ['headers' => ['Origin' => self::ORIGIN], 'json' => $area]);
    }

    /** @param array<string, string> $headers */
    private function visit(Client $client, array $headers = []): ResponseInterface
    {
        return $client->request('POST', '/api/telemetry', [
            'headers' => $headers + ['Origin' => self::ORIGIN, 'User-Agent' => 'Mozilla/5.0 Firefox/130.0'],
            'json'    => ['event' => 'pageview', 'path' => '/en'],
        ]);
    }

    private function hits(string $metric): int
    {
        return (int) self::getContainer()->get(Connection::class)->fetchOne(
            'SELECT COALESCE(SUM(hits), 0) FROM insights_daily WHERE metric = ?',
            [$metric],
        );
    }

    private function client(): Client
    {
        $client = self::createClient();
        $client->disableReboot();
        $client->setDefaultOptions(['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();

        foreach (['insights.dedupe', 'cache.rate_limiter'] as $name) {
            $pool = self::getContainer()->get($name);
            self::assertInstanceOf(AdapterInterface::class, $pool);
            $pool->clear();
        }

        return $client;
    }
}
