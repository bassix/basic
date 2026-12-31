<?php

declare(strict_types=1);

namespace App\Tests\Functional\Mail;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailPreviews;
use App\Core\Mail\Application\MailTransportFactory;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class MailPreviewsTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testEveryAdminAreaProfileCanPreviewWithoutWritingQueuingOrLeakingInternalCanaries(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $canary = CanaryOperator::create();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Preview Studio', 'en', Settings::LOCALES, 'Europe/Berlin'));
        $em->flush();
        $dispatcher = self::createMock(MailDispatcher::class);
        $dispatcher->expects(self::never())->method('dispatch');
        self::getContainer()->set(MailDispatcher::class, $dispatcher);
        $transport = self::createMock(MailTransportFactory::class);
        $transport->expects(self::never())->method('transport');
        self::getContainer()->set(MailTransportFactory::class, $transport);
        $before = $this->mailRows();

        foreach ([Profile::Admin, Profile::Editorial, Profile::Contact] as $profile) {
            self::signInAs($client, self::staff($profile->name . '@example.invalid', profiles: [$profile]));
            $list = $client->request('GET', '/api/admin/mail-previews');
            self::assertSame(200, $list->getStatusCode());
            $templates = [...MailPreviews::TEMPLATES, 'password-reset-requests-customer'];
            self::assertSame($templates, $list->toArray()['templates']);
            self::assertSame(MailPreviews::LOCALES, $list->toArray()['locales']);

            foreach ($templates as $template) {
                foreach (MailPreviews::LOCALES as $locale) {
                    $response = $client->request('GET', '/api/admin/mail-previews/' . $template . '/' . $locale);
                    self::assertSame(200, $response->getStatusCode());
                    self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
                    $preview = $response->toArray();
                    self::assertStringContainsString($canary->operator->legalName, $preview['text']);
                    $observed = $response->getContent() . json_encode($response->getHeaders(), \JSON_THROW_ON_ERROR);

                    foreach (array_diff($canary->hidden, $canary->contacts) as $hidden) {
                        foreach (CanaryOperator::variants($hidden) as $variant) {
                            self::assertStringNotContainsString($variant, $observed);
                        }
                    }

                    if ('contact-confirmation' === $template) {
                        self::assertStringNotContainsString('visitor@example.invalid', strip_tags($preview['html']) . $preview['text']);
                        self::assertStringContainsString('https://', $preview['text']);
                    }
                }
            }
        }
        self::assertSame($before, $this->mailRows());

        foreach (['invitation/xx', 'unknown/en', 'base/en'] as $invalid) {
            self::assertSame(404, $client->request('GET', '/api/admin/mail-previews/' . $invalid)->getStatusCode());
        }
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $log = json_encode($handler->getRecords(), \JSON_THROW_ON_ERROR);

        foreach ($canary->hidden as $hidden) {
            foreach (CanaryOperator::variants($hidden) as $variant) {
                self::assertStringNotContainsString($variant, $log);
            }
        }
    }

    public function testAnonymousReceivesNoPreview(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        foreach (['/api/admin/mail-previews', '/api/admin/mail-previews/invitation/en'] as $url) {
            self::assertSame(401, $client->request('GET', $url)->getStatusCode());
        }
        self::assertSame([0, 0], $this->mailRows());
    }

    public function testAccountsWithoutTheStyleguideRightReceiveNoPreview(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturn([]);
        self::getContainer()->set(PermissionCatalog::class, $catalog);
        self::signInAs($client, self::staff('no-right@example.invalid'));

        foreach (['/api/admin/mail-previews', '/api/admin/mail-previews/invitation/en'] as $url) {
            $response = $client->request('GET', $url);
            self::assertSame(403, $response->getStatusCode());
            self::assertStringNotContainsString('html', $response->getContent(false));
        }
        self::assertSame([0, 0], $this->mailRows());
    }

    /** @return list<int> */
    private function mailRows(): array
    {
        return array_map(static fn (string $table): int => (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table), ['mail_intent', 'messenger_messages']);
    }
}
