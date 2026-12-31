<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Contact\Application\ContactRulesReader;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\UsagePolicy;
use App\Core\Site\Application\CommentRulesReader;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StarterModules;
use Psr\Log\NullLogger;

final class ModuleSettingsTest extends ApiTestCase
{
    use StaffAccounts;

    private const array VALUES = [
        'contact'    => ['confirmation' => true, 'notifyOperator' => false, 'retentionDays' => 42],
        'comments'   => ['defaultOpen' => false, 'customersOnly' => true, 'notifyOperator' => false],
        'blog'       => ['view' => 'list'],
        'customers'  => ['registration' => 'open', 'accountHeaderLink' => false],
        'statistics' => ['retentionDays' => 77, 'respectPrivacySignals' => false],
    ];

    private const array HEADERS = ['Origin' => 'http://localhost'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testNewsletterReadsTheLiveSafetyStopWithoutASettingsWritePath(): void
    {
        $client = $this->client();
        $url = '/api/admin/modules/newsletter/settings';
        self::assertSame(401, $client->request('GET', $url)->getStatusCode());
        self::signInAs($client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        self::assertSame(403, $client->request('GET', $url)->getStatusCode());
        self::signInAs($client, self::staff('admin@example.org'));
        self::assertFalse($client->request('GET', $url)->toArray()['held']);
        self::getContainer()->get(\App\Core\Mail\Application\BulkMailHolds::class)->hold(new \DateTimeImmutable());
        $response = $client->request('GET', $url);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame(['blockedReason' => 'no_account', 'recoveryHeld' => false, 'held' => true, 'hasPublicList' => false], $response->toArray());
        self::getContainer()->get(\App\Core\Newsletter\Application\NewsletterHolds::class)->setRecoveryHold(false, new \DateTimeImmutable(), '2025-01-01', 'Source lost');
        $settings = $client->request('GET', $url)->toArray();
        self::assertSame('2025-01-01', $settings['releaseSince']);
        self::assertSame('Source lost', $settings['releaseReason']);
        self::assertSame(404, $client->request('PUT', $url, ['headers' => self::HEADERS, 'json' => ['held' => false]])->getStatusCode());
        self::getContainer()->get(ModuleStates::class)->save('newsletter', false);
        self::assertSame(404, $client->request('GET', $url)->getStatusCode());
    }

    public function testReplaceReadValidateAndDelegate(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('admin@example.org'));

        foreach (['admin', 'unknown'] as $missing) {
            self::assertSame(404, $client->request('GET', '/api/admin/modules/' . $missing . '/settings')->getStatusCode());
        }
        $old = self::db()->fetchAssociative('SELECT * FROM settings');

        foreach (self::VALUES as $id => $values) {
            $url = '/api/admin/modules/' . $id . '/settings';
            $response = $client->request('GET', $url);
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            $before = $response->toArray();
            $key = array_key_first($values);
            $bad = $client->request('PUT', $url, ['headers' => self::HEADERS, 'json' => [$key => 0] + $values]);
            self::assertSame(422, $bad->getStatusCode());
            self::assertSame([['field' => $key, 'code' => 'invalid']], $bad->toArray(false)['violations']);
            $options = ['headers' => self::HEADERS, 'json' => $values];

            if ('statistics' === $id) {
                self::assertSame('confirmation_required', $client->request('PUT', $url, $options)->toArray(false)['violations'][0]['code']);
                $options['json']['confirmPrivacySignals'] = true;
            }
            self::assertSame($before, $client->request('GET', $url)->toArray());
            self::assertSame($values, $client->request('PUT', $url, $options)->toArray());
            self::assertSame($values, $client->request('GET', $url)->toArray());
        }
        $container = self::getContainer();
        self::assertSame(42, $container->get(ContactRulesReader::class)()?->retentionDays);
        self::assertTrue($container->get(CommentRulesReader::class)()?->customersOnly);
        self::assertSame(77, $container->get(UsagePolicy::class)->retentionDays());
        self::assertSame('open', $container->get(CustomerRegistrationMode::class)->current());
        self::assertSame('list', $client->request('GET', '/api/site')->toArray()['blog']['view']);
        $identity = $client->request('GET', '/api/admin/settings/identity')->toArray();
        self::assertSame('open', $identity['registration']);
        self::assertFalse($identity['accountHeaderLink']);
        $identity['accountHeaderLink'] = true;
        self::assertSame(200, $client->request('PUT', '/api/admin/settings/identity', ['headers' => self::HEADERS, 'json' => $identity])->getStatusCode());
        $security = $client->request('GET', '/api/admin/settings/security')->toArray();
        self::assertSame(77, $security['usage']['retentionDays']);
        self::assertFalse($security['usage']['respectPrivacySignals']);
        unset($security['usagePrivacy']);
        $security['usage']['retentionDays'] = 99;
        self::assertSame(200, $client->request('PUT', '/api/admin/settings/security', ['headers' => self::HEADERS, 'json' => $security])->getStatusCode());
        $content = $client->request('GET', '/api/admin/settings/content')->toArray();
        self::assertTrue($content['contact']['confirmation']);
        self::assertSame(self::VALUES['comments'], $content['comments']);
        unset($content['legal']['termsAvailable'], $content['cookieNotice']['customPrivacy'], $content['cookieNotice']['locales']);
        $content['contact']['confirmation'] = false;
        self::assertSame(200, $client->request('PUT', '/api/admin/settings/content', ['headers' => self::HEADERS, 'json' => $content])->getStatusCode());
        self::assertSame($old, self::db()->fetchAssociative('SELECT * FROM settings'));

        foreach (self::VALUES as $id => $values) {
            $values = match ($id) {
                'contact'    => ['confirmation' => false] + $values,
                'customers'  => array_replace($values, ['accountHeaderLink' => true]),
                'statistics' => ['retentionDays' => 99] + $values,
                default      => $values,
            };
            $url = '/api/admin/modules/' . $id . '/settings';
            self::assertSame($values, $client->request('GET', $url)->toArray());
            $container->get(ModuleStates::class)->save($id, false);
            self::assertSame(404, $client->request('GET', $url)->getStatusCode());
            self::assertSame(404, $client->request('PUT', $url, ['headers' => self::HEADERS, 'json' => $values])->getStatusCode());
        }
    }

    public function testGuardAndRememberedSession(): void
    {
        $client = $this->client();
        $before = self::db()->fetchAllAssociative('SELECT * FROM module_settings ORDER BY module, setting_key');

        foreach ([401, 403, 200] as $status) {
            if (403 === $status) {
                self::signInAs($client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
            }

            if (200 === $status) {
                $jar = $client->getKernelBrowser()->getCookieJar();
                $jar->clear();
                self::staff('remember@example.org');
                self::assertSame(200, $client->request('POST', '/api/login', ['headers' => self::HEADERS, 'json' => self::credentials('remember@example.org', override: ['remember' => true])])->getStatusCode());
                $jar->expire('__Host-bx_session', '/', 'localhost');
            }

            foreach (self::VALUES as $id => $values) {
                $url = '/api/admin/modules/' . $id . '/settings';
                self::assertSame($status, $client->request('GET', $url)->getStatusCode());
                $response = $client->request('PUT', $url, ['headers' => self::HEADERS, 'json' => $values]);
                self::assertSame(200 === $status ? 403 : $status, $response->getStatusCode());

                if (200 === $status) {
                    self::assertSame('password_confirmation_required', $response->toArray(false)['code']);
                }
            }
        }
        self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM module_settings ORDER BY module, setting_key'));
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $definitions = StarterModules::effective();

        foreach ([...array_keys(self::VALUES), 'newsletter'] as $id) {
            $definition = $definitions[$id] ?? throw new \LogicException('Missing module.');
            $definitions[$id] = array_replace($definition, ['available' => true, 'default' => true]);
        }
        $container->set(ModuleGate::class, new ModuleGate($definitions, $container->get(ModuleStates::class), new NullLogger()));
        $container->get(SettingsSeeder::class)->seed();

        return $client;
    }
}
