<?php

declare(strict_types=1);

namespace App\Tests\Functional\Mail;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Domain\MailSuppression;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/** R-33-31 and R-33-35: the deliverability endpoints are admin only; the list shows active blocks and a block can be lifted once. */
final class MailDeliverabilityApiTest extends ApiTestCase
{
    use StaffAccounts;
    private const array MUTATION = ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json']];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testOnlyTheAdministratorSeesAndLiftsSuppressions(): void
    {
        $id = Uuid::v7()->toRfc4122();
        $suppressions = self::getContainer()->get(MailSuppressions::class);
        self::assertInstanceOf(MailSuppressions::class, $suppressions);
        $suppressions->add(new MailSuppression($id, 'ghost@example.com', 'hard_bounce', '5.1.1', new \DateTimeImmutable('2031-03-04T10:00:00Z')));

        $anonymous = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $denied = $anonymous->request('GET', '/api/admin/mail/suppressions?page=1&size=20');
        self::assertSame(401, $denied->getStatusCode());
        self::assertArrayNotHasKey('items', $denied->toArray(false));
        self::assertArrayNotHasKey('total', $denied->toArray(false));
        self::assertStringNotContainsString('ghost@example.com', $denied->getContent(false));

        foreach ([Profile::Editorial, Profile::Contact] as $profile) {
            $other = $this->signedIn($profile, 'other-' . $profile->value . '@example.org');
            $denied = $other->request('GET', '/api/admin/mail/suppressions?page=1&size=20');
            self::assertSame(403, $denied->getStatusCode());
            self::assertArrayNotHasKey('items', $denied->toArray(false));
            self::assertArrayNotHasKey('total', $denied->toArray(false));
            self::assertStringNotContainsString('ghost@example.com', $denied->getContent(false));
            self::assertSame(403, $other->request('GET', '/api/admin/mail/diagnostics')->getStatusCode());
            self::assertSame(403, $other->request('DELETE', '/api/admin/mail/suppressions/' . $id, self::MUTATION)->getStatusCode());
            self::assertSame([$id], array_column($suppressions->active(25, 0), 'id'), 'A forbidden lift keeps the stored block active.');
            self::assertSame(403, $other->request('DELETE', '/api/admin/mail/newsletter-hold', self::MUTATION)->getStatusCode());
        }
        $admin = $this->signedIn(Profile::Admin, 'deliverability-admin@example.org');
        self::assertSame(403, $admin->request('DELETE', '/api/admin/mail/newsletter-hold', ['headers' => ['Content-Type' => 'application/json']])->getStatusCode(), 'a mutation without the site Origin is refused');
        $list = $admin->request('GET', '/api/admin/mail/suppressions');
        self::assertSame(200, $list->getStatusCode());
        self::assertStringContainsString('no-store', $list->getHeaders()['cache-control'][0]);
        self::assertSame([['id' => $id, 'address' => 'ghost@example.com', 'reason' => 'hard_bounce', 'statusCode' => '5.1.1', 'createdAt' => '2031-03-04T10:00:00+00:00']], $list->toArray()['items']);

        self::assertFalse($list->toArray()['newsletterHeld']);
        self::assertSame(404, $admin->request('DELETE', '/api/admin/mail/newsletter-hold', self::MUTATION)->getStatusCode(), 'nothing held, nothing to resume');
        $r = $admin->request('DELETE', '/api/admin/mail/suppressions/' . $id, self::MUTATION);
        self::assertSame(204, $r->getStatusCode(), $r->getContent(false));
        self::assertSame(404, $admin->request('DELETE', '/api/admin/mail/suppressions/' . $id, self::MUTATION)->getStatusCode(), 'lifting twice finds nothing active');
        self::assertSame([], $admin->request('GET', '/api/admin/mail/suppressions')->toArray()['items']);
    }

    public function testLiftingANonAdjacentPairKeepsTheSentinelAndNewsletterHold(): void
    {
        $suppressions = self::getContainer()->get(MailSuppressions::class);
        self::assertInstanceOf(MailSuppressions::class, $suppressions);
        $ids = [];

        foreach (['first', 'sentinel', 'third'] as $index => $label) {
            $ids[] = $id = Uuid::v7()->toRfc4122();
            $suppressions->add(new MailSuppression($id, $label . '@example.invalid', 'hard_bounce', '5.1.1', new \DateTimeImmutable('2031-03-04 10:0' . $index . ':00')));
        }
        self::getContainer()->get(BulkMailHolds::class)->hold(new \DateTimeImmutable());
        $admin = $this->signedIn(Profile::Admin, 'bulk-lift-admin@example.org');

        foreach ([$ids[0], $ids[2]] as $id) {
            self::assertSame(204, $admin->request('DELETE', '/api/admin/mail/suppressions/' . $id, self::MUTATION)->getStatusCode());
        }
        self::assertSame(404, $admin->request('DELETE', '/api/admin/mail/suppressions/' . $ids[0], self::MUTATION)->getStatusCode());
        $list = $admin->request('GET', '/api/admin/mail/suppressions')->toArray();
        self::assertSame([$ids[1]], array_column($list['items'], 'id'));
        self::assertTrue($list['newsletterHeld'], 'Lifting blocks never resumes sending.');
    }

    public function testAnInvalidSelectorReturnsAnActionableDiagnosticRatherThan500(): void
    {
        $admin = $this->signedIn(Profile::Admin, 'diagnostic-admin@example.org');
        $dns = $this->createMock(\App\Core\Mail\Application\DnsResolver::class);
        $dns->expects(self::exactly(2))->method('txt')->willReturn([]);
        $dns->method('mx')->willReturn([]);
        self::getContainer()->set(\App\Core\Mail\Application\MailDiagnostics::class, new \App\Core\Mail\Application\MailDiagnostics($dns, new \App\Core\Shared\Application\MailConfiguration('null://null', 'noreply@example.com', '', '', 600), new \Symfony\Component\Cache\Adapter\ArrayAdapter(), 'invalid-selector.example#'));
        $response = $admin->request('GET', '/api/admin/mail/diagnostics');
        self::assertSame(200, $response->getStatusCode());
        self::assertSame('', $response->toArray()['selector']);
        self::assertSame(['name' => 'dkim', 'state' => 'syntax_error', 'code' => 'dkim.invalid_selector'], $response->toArray()['checks'][1]);
        self::assertStringNotContainsString('invalid-selector.example#', $response->getContent());

        foreach (['total', 'page', 'pages', 'size'] as $field) {
            self::assertNull($response->toArray()[$field]);
        }
    }

    public function testEveryActiveSuppressionIsReachableInStableBoundedPages(): void
    {
        $expected = $this->suppressionHistory();
        $admin = $this->signedIn(Profile::Admin, 'paging-admin@example.org');
        self::getContainer()->get(BulkMailHolds::class)->hold(new \DateTimeImmutable());

        foreach ([20, 25, 50, 100] as $size) {
            $seen = [];
            $pages = (int) ceil(225 / $size);

            for ($page = 1; $page <= $pages; ++$page) {
                $response = $admin->request('GET', '/api/admin/mail/suppressions?page=' . $page . '&size=' . $size);
                self::assertSame(200, $response->getStatusCode());
                self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
                $body = $response->toArray();
                self::assertSame([
                    'domain' => null, 'selector' => null, 'checks' => null, 'warnings' => null, 'note' => null,
                    'items'  => \array_slice($expected, ($page - 1) * $size, $size), 'newsletterHeld' => true,
                    'total'  => 225, 'page' => $page, 'pages' => $pages, 'size' => $size,
                ], $body);
                self::assertStringNotContainsString('suppression-040@example.invalid', $response->getContent());
                self::assertStringNotContainsString('anonymized:', $response->getContent());
                self::assertStringNotContainsString('lifted:', $response->getContent());
                array_push($seen, ...array_column($body['items'], 'id'));
            }
            self::assertSame(array_column($expected, 'id'), $seen, 'Every row occurs once, including tied creation times and rows beyond 200.');
        }

        foreach (['page=2' => [2, 25], 'size=25' => [1, 25]] as $query => [$page, $size]) {
            $body = $admin->request('GET', '/api/admin/mail/suppressions?' . $query)->toArray();
            self::assertSame(225, $body['total']);
            self::assertSame($page, $body['page']);
            self::assertSame($size, $body['size']);
            self::assertSame((int) ceil(225 / $size), $body['pages']);
            self::assertSame(\array_slice($expected, ($page - 1) * $size, $size), $body['items']);
        }
        $default = $admin->request('GET', '/api/admin/mail/suppressions')->toArray();
        self::assertSame(\array_slice($expected, 0, 25), $default['items']);
        self::assertSame([225, 1, 9, 25, true], [$default['total'], $default['page'], $default['pages'], $default['size'], $default['newsletterHeld']]);

        foreach ([13, 100000] as $page) {
            $body = $admin->request('GET', '/api/admin/mail/suppressions?page=' . $page . '&size=20')->toArray();
            self::assertSame([], $body['items']);
            self::assertSame([225, $page, 12, 20, true], [$body['total'], $body['page'], $body['pages'], $body['size'], $body['newsletterHeld']]);
        }
        // Maximum valid operands must produce a safe offset, never wrap back to the first page.
        $body = $admin->request('GET', '/api/admin/mail/suppressions?page=100000&size=100')->toArray();
        self::assertSame([[], 225, 100000, 3, 100, true], [$body['items'], $body['total'], $body['page'], $body['pages'], $body['size'], $body['newsletterHeld']]);

        self::assertSame(204, $admin->request('DELETE', '/api/admin/mail/suppressions/' . $expected[0]['id'], self::MUTATION)->getStatusCode());
        $body = $admin->request('GET', '/api/admin/mail/suppressions?page=9&size=25')->toArray();
        self::assertSame([224, 9, 9, 25, true], [$body['total'], $body['page'], $body['pages'], $body['size'], $body['newsletterHeld']]);
        self::assertSame(\array_slice($expected, 201), $body['items']);

        foreach (\array_slice($expected, 1, 24) as $row) {
            self::assertSame(204, $admin->request('DELETE', '/api/admin/mail/suppressions/' . $row['id'], self::MUTATION)->getStatusCode());
        }
        $body = $admin->request('GET', '/api/admin/mail/suppressions?page=9&size=25')->toArray();
        self::assertSame([[], 200, 9, 8, 25, true], [$body['items'], $body['total'], $body['page'], $body['pages'], $body['size'], $body['newsletterHeld']]);
        self::assertSame(\array_slice($expected, 200), $admin->request('GET', '/api/admin/mail/suppressions?page=8&size=25')->toArray()['items']);
        self::assertSame(204, $admin->request('DELETE', '/api/admin/mail/newsletter-hold', self::MUTATION)->getStatusCode());
        self::assertFalse($admin->request('GET', '/api/admin/mail/suppressions?page=100000')->toArray()['newsletterHeld']);
    }

    public function testEmptyPagesStillReportTotalsAndTheIndependentHold(): void
    {
        $admin = $this->signedIn(Profile::Admin, 'empty-paging-admin@example.org');
        $admin->disableReboot();
        $suppressions = $this->createMock(MailSuppressions::class);
        $suppressions->method('countActive')->willReturn(0);
        $suppressions->expects(self::never())->method('active');
        self::getContainer()->set(MailSuppressions::class, $suppressions);

        foreach ([false, true] as $held) {
            if ($held) {
                self::getContainer()->get(BulkMailHolds::class)->hold(new \DateTimeImmutable());
            }

            foreach ([1, 100000] as $page) {
                $body = $admin->request('GET', '/api/admin/mail/suppressions?page=' . $page)->toArray();
                self::assertSame([[], 0, $page, 0, 25, $held], [$body['items'], $body['total'], $body['page'], $body['pages'], $body['size'], $body['newsletterHeld']]);
            }
        }
    }

    public function testReadOnlyPagingCannotLiftOrResumeAndWritesAffectOnlyTheirOwnState(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $catalog = self::createStub(PermissionCatalog::class);
        $actions = ['admin.access', 'mail.accounts.read'];
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array {
            return $actions;
        });
        self::getContainer()->set(PermissionCatalog::class, $catalog);
        self::signInAs($client, self::staff('read-only-mail@example.invalid'));
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(MailSuppressions::class)->add(new MailSuppression($id, 'anonymized:canary-erased-key', 'hard_bounce', '5.1.1', new \DateTimeImmutable()));
        self::getContainer()->get(BulkMailHolds::class)->hold(new \DateTimeImmutable());

        foreach ([20, 50] as $size) {
            foreach ([1, 2] as $page) {
                $response = $client->request('GET', '/api/admin/mail/suppressions?page=' . $page . '&size=' . $size);
                self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
                $body = $response->toArray();
                self::assertSame([1, 1, true], [$body['total'], $body['pages'], $body['newsletterHeld']]);
                self::assertCount(1 === $page ? 1 : 0, $body['items']);
                self::assertStringNotContainsString('canary-erased-key', $response->getContent());

                if (1 === $page) {
                    self::assertNull($body['items'][0]['address']);
                }
            }
        }

        foreach (['/api/admin/mail/suppressions/' . $id, '/api/admin/mail/newsletter-hold'] as $path) {
            $response = $client->request('DELETE', $path, self::MUTATION);
            self::assertSame(403, $response->getStatusCode());
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
            $body = $client->request('GET', '/api/admin/mail/suppressions')->toArray();
            self::assertSame([1, true], [$body['total'], $body['newsletterHeld']]);
        }
        $actions[] = 'mail.accounts.write';
        self::assertSame(204, $client->request('DELETE', '/api/admin/mail/newsletter-hold', self::MUTATION)->getStatusCode());
        $body = $client->request('GET', '/api/admin/mail/suppressions')->toArray();
        self::assertSame([1, false], [$body['total'], $body['newsletterHeld']]);
        self::getContainer()->get(BulkMailHolds::class)->hold(new \DateTimeImmutable());
        self::assertSame(204, $client->request('DELETE', '/api/admin/mail/suppressions/' . $id, self::MUTATION)->getStatusCode());
        $body = $client->request('GET', '/api/admin/mail/suppressions?size=50')->toArray();
        self::assertSame([[], 0, 0, true], [$body['items'], $body['total'], $body['pages'], $body['newsletterHeld']]);
    }

    public function testOutOfRangePagesSkipTheRowQuery(): void
    {
        $admin = $this->signedIn(Profile::Admin, 'out-of-range-admin@example.org');
        $admin->disableReboot();
        $suppressions = $this->createMock(MailSuppressions::class);
        $suppressions->method('countActive')->willReturn(225);
        $suppressions->expects(self::never())->method('active');
        self::getContainer()->set(MailSuppressions::class, $suppressions);
        $body = $admin->request('GET', '/api/admin/mail/suppressions?page=10&size=25')->toArray();
        self::assertSame([[], 225, 10, 9, 25], [$body['items'], $body['total'], $body['page'], $body['pages'], $body['size']]);
    }

    public function testMalformedPagingIsRejectedBeforeSuppressionOrHoldQueries(): void
    {
        $admin = $this->signedIn(Profile::Admin, 'invalid-paging-admin@example.org');
        $admin->disableReboot();
        $this->forbidSuppressionReads();
        $invalid = ['', '0', '-1', '+1', '01', '1.0', '1e2', ' 20', '20 ', "20\n", 'canary-invalid@example.invalid', str_repeat('9', 1000)];

        foreach (['page', 'size'] as $field) {
            foreach ($invalid as $value) {
                $response = $admin->request('GET', '/api/admin/mail/suppressions?' . $field . '=' . rawurlencode($value));
                self::assertSame(422, $response->getStatusCode());
                self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
                self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
                self::assertSame('validation', $response->toArray(false)['code']);
                self::assertSame([['field' => $field, 'code' => 'invalid']], $response->toArray(false)['violations']);
                self::assertStringNotContainsString('canary-invalid@example.invalid', $response->getContent(false));
                self::assertArrayNotHasKey('items', $response->toArray(false));
                self::assertArrayNotHasKey('total', $response->toArray(false));
            }
        }

        foreach (['page[]=1', 'size[x]=20', 'page=100001', 'page=' . \PHP_INT_MAX, 'size=10', 'size=21', 'size=101', 'size=200'] as $query) {
            self::assertSame(422, $admin->request('GET', '/api/admin/mail/suppressions?' . $query)->getStatusCode(), $query);
        }
    }

    public function testAuthorizationPrecedesPagingValidationAndAllReads(): void
    {
        foreach ([null, Profile::Editorial, Profile::Contact] as $profile) {
            $client = null === $profile ? self::createClient() : $this->signedIn($profile, 'paging-denied-' . $profile->value . '@example.org');
            $client->disableReboot();
            $this->forbidSuppressionReads();

            foreach (['', '?page=1&size=20', '?page[]=invalid&size=9999999999999999'] as $query) {
                $response = $client->request('GET', '/api/admin/mail/suppressions' . $query);
                self::assertSame(null === $profile ? 401 : 403, $response->getStatusCode());
                self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);

                foreach (['items', 'total', 'newsletterHeld'] as $field) {
                    self::assertArrayNotHasKey($field, $response->toArray(false));
                }
            }
            self::ensureKernelShutdown();
        }
    }

    public function testResumingAHeldNewsletterAuditsTheActorOnce(): void
    {
        $admin = $this->signedIn(Profile::Admin, 'hold-admin@example.org');
        $user = self::getContainer()->get(\Symfony\Bundle\SecurityBundle\Security::class)->getUser();
        self::assertNotNull($user);
        self::getContainer()->get(BulkMailHolds::class)->hold(new \DateTimeImmutable());
        self::assertSame(204, $admin->request('DELETE', '/api/admin/mail/newsletter-hold', self::MUTATION)->getStatusCode());
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(\Monolog\Handler\TestHandler::class, $logs);
        $records = array_values(array_filter($logs->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'newsletter_hold_resume' === ($record->context['event'] ?? null)));
        self::assertCount(1, $records);
        self::assertSame($user->getUserIdentifier(), $records[0]->context['actor']);
        self::assertSame('security', $records[0]->channel);
        self::assertStringNotContainsString('hold-admin@example.org', json_encode($records[0]->toArray(), \JSON_THROW_ON_ERROR));
        self::assertSame(404, $admin->request('DELETE', '/api/admin/mail/newsletter-hold', self::MUTATION)->getStatusCode());
    }

    private function forbidSuppressionReads(): void
    {
        $suppressions = $this->createMock(MailSuppressions::class);
        $suppressions->expects(self::never())->method('active');
        $suppressions->expects(self::never())->method('countActive');
        self::getContainer()->set(MailSuppressions::class, $suppressions);
        $holds = $this->createMock(BulkMailHolds::class);
        $holds->expects(self::never())->method('isHeld');
        self::getContainer()->set(BulkMailHolds::class, $holds);
    }

    /** @return list<array{id:string,address:?string,reason:string,statusCode:string,createdAt:string}> */
    private function suppressionHistory(): array
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $rows = [];
        $at = new \DateTimeImmutable('2031-03-04T10:00:00Z');

        for ($i = 0; $i < 225; ++$i) {
            $id = \sprintf('00000000-0000-4000-8000-%012d', $i);
            $address = \sprintf('suppression-%03d@example.invalid', $i);
            $createdAt = $at->modify('+' . intdiv($i, 4) . ' seconds');
            $em->persist(new MailSuppression($id, $address, 'hard_bounce', '5.1.1', $createdAt));
            $rows[] = ['id' => $id, 'address' => 40 === $i ? null : $address, 'reason' => 'hard_bounce', 'statusCode' => '5.1.1', 'createdAt' => $createdAt->format(DATE_ATOM)];
        }
        $lifted = new MailSuppression('00000000-0000-4000-8000-999999999999', 'lifted:canary-audit-1673', 'hard_bounce', '5.1.1', $at->modify('+1 day'));
        $lifted->lift($at->modify('+2 days'), 'audit-actor-1673');
        $em->persist($lifted);
        $em->flush();
        self::getContainer()->get(ForgetMailRecords::class)->forgetAddressesWithoutReason(['suppression-040@example.invalid']);

        return array_reverse($rows);
    }

    private function signedIn(Profile $profile, string $email): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::signInAs($client, self::staff($email, profiles: [$profile]));

        return $client;
    }
}
