<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\RegistrationBudgets;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\MutableClock;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class AccountEmailChangeTest extends ApiTestCase
{
    use \App\Tests\Support\CustomerAccounts;
    use StaffAccounts;

    private const string OLD = 'old-canary@example.org';
    private const string NEW = 'new-canary@example.org';
    private const int LINK_LIFETIME = 48 * 3600;
    private const int CHECKS_PER_HOUR = 60;
    private const int REDEMPTIONS_PER_HOUR = 10;
    private const int MAIL_COOLDOWN = 900;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;
    private MutableClock $clock;
    private string $id;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->id = self::staff(self::OLD, profiles: [Profile::Customer]);
        self::signInAs($this->client, $this->id);
    }

    public function testDirectoryClaimReplacesTheLinkWithANeutralPendingRequest(): void
    {
        self::customerWith(self::NEW, null);
        $before = $this->client->request('GET', '/api/me')->toArray();
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        self::assertSame([...$before, 'emailChangePending' => true], $this->client->request('GET', '/api/me')->toArray());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(202, $this->requestChange('third@example.org')->getStatusCode());
        [$token] = $this->link();
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        self::assertSame(410, $this->confirm($token)->getStatusCode());
        self::assertSame([null], self::db()->fetchFirstColumn('SELECT new_email FROM invitation WHERE revoked_at IS NULL'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testEncodedEmailCheckLeavesTheLinkUnused(): void
    {
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        [$token] = $this->link();
        $browser = $this->client->getKernelBrowser();
        $browser->jsonRequest('POST', 'https://localhost/api/account/email/account/chec%6B', $this->linkBody($token), ['HTTP_ORIGIN' => 'http://localhost']);
        self::assertSame(200, $browser->getResponse()->getStatusCode());
        self::assertJsonStringEqualsJsonString(json_encode(['newEmail' => self::NEW], JSON_THROW_ON_ERROR), (string) $browser->getResponse()->getContent());
        self::assertSame(self::OLD, $this->client->request('GET', '/api/me')->toArray()['email']);
        self::assertSame(['newEmail' => self::NEW], $this->check($token)->toArray());
    }

    public function testRequestAndChecksAreReadOnlyAndTheLatestLinkReplacesThePreviousOne(): void
    {
        $before = $this->client->request('GET', '/api/me')->toArray();
        $response = $this->requestChange(self::NEW);
        self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent()]);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame([...$before, 'emailChangePending' => true], $this->client->request('GET', '/api/me')->toArray());
        [$token, $url] = $this->link();
        self::assertStringContainsString('/de/konto/e-mail-bestaetigen?token=', $url);
        $row = self::db()->fetchAssociative('SELECT token_hash, expires_at, created_at, entry FROM invitation');
        self::assertIsArray($row);
        self::assertNotSame($token, $row['token_hash']);
        self::assertSame(self::LINK_LIFETIME, strtotime($row['expires_at']) - strtotime($row['created_at']));
        self::assertSame('account', $row['entry']);
        self::assertSame(['newEmail' => self::NEW], $this->check($token)->toArray());
        self::assertSame(404, $this->client->request('GET', '/api/account/email/account')->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NOT NULL'));
        self::assertSame(self::OLD, $this->client->request('GET', '/api/me')->toArray()['email']);

        $this->clock->advance(self::MAIL_COOLDOWN);
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        self::assertSame(410, $this->check($token)->getStatusCode());
        [$replacement] = $this->link();
        self::assertNotSame($token, $replacement);
        self::assertSame(['newEmail' => self::NEW], $this->check($replacement)->toArray());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE revoked_at IS NULL'));
        self::assertSame(202, $this->requestChange('third@example.org')->getStatusCode());
        self::assertSame(429, $this->requestChange('fourth@example.org')->getStatusCode());
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
    }

    /** @return iterable<string, array{string, non-empty-list<Profile>}> */
    public static function occupied(): iterable
    {
        foreach (['active', 'pending', 'deactivated', 'trash'] as $status) {
            yield $status => [$status, [Profile::Customer]];
        }

        yield 'staff' => ['active', [Profile::Contact]];
    }

    /** @param non-empty-list<Profile> $profiles */
    #[DataProvider('occupied')]
    public function testOccupiedAddressesAnswerIdenticallyAndSpendTheMailWindowOfAChange(string $status, array $profiles): void
    {
        self::staff(self::NEW, $status, $profiles);
        $users = self::getContainer()->get(Users::class);
        $requester = $users->byId($this->id) ?? throw new \LogicException();
        $requester->rename('Requester canary 1945');
        $users->save($requester);
        $before = $this->client->request('GET', '/api/me')->toArray();
        $response = $this->requestChange(self::NEW);
        self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent()]);
        self::assertSame([...$before, 'emailChangePending' => true], $this->client->request('GET', '/api/me')->toArray());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE new_email IS NULL'));
        self::assertSame(['account-exists'], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
        self::assertSame(self::NEW, self::db()->fetchOne('SELECT address FROM mail_intent'));
        $notice = self::getContainer()->get(MailMessageBuilder::class)->build($this->intent('account-exists'))->email;
        $text = \App\Tests\Support\StreamContents::read($notice->getTextBody() ?? '');
        self::assertStringContainsString('angefragt, diese Adresse für ein Konto', $text);
        self::assertStringNotContainsString('ein Konto bei Basic Demo zu erstellen', $text);
        self::assertStringNotContainsString(self::OLD, $notice->toString());
        self::assertStringNotContainsString('Requester canary 1945', $notice->toString());
        self::assertFalse(self::getContainer()->get(RegistrationBudgets::class)->changeMail(self::NEW));
        self::assertTrue(self::getContainer()->get(RegistrationBudgets::class)->mail(self::NEW), 'The mail window of a registration for this address is untouched.');
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'), 'The repeated request stored nothing, as for a free address.');
    }

    /** @return iterable<string, array{string}> */
    public static function destinations(): iterable
    {
        foreach (['free', 'active', 'pending', 'deactivated', 'trash'] as $status) {
            yield $status => [$status];
        }
    }

    #[DataProvider('destinations')]
    public function testAcceptedRequestKillsAnEarlierLinkForEveryDestination(string $status): void
    {
        self::assertSame(202, $this->requestChange('earlier@example.org')->getStatusCode());
        [$earlier] = $this->link();
        $this->destination($status);
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        self::assertSame(410, $this->check($earlier)->getStatusCode());
        self::assertSame(410, $this->confirm($earlier)->getStatusCode());
        self::assertSame(self::OLD, self::db()->fetchOne('SELECT email FROM app_user WHERE id = ?', [$this->id]));
    }

    /** @return iterable<string, array{string, string, int}> */
    public static function exhaustedWindows(): iterable
    {
        $windows = ['client', 'account_client', 'account', 'global', 'changes', 'mails', 'cooldown', 'queue'];

        foreach (self::destinations() as [$status]) {
            foreach ($windows as $window) {
                $accepted = \in_array($window, ['cooldown', 'queue'], true);

                yield $status . '-' . $window => [$status, $window, $accepted ? 202 : 429];
            }
        }
    }

    #[DataProvider('exhaustedWindows')]
    public function testEveryExhaustedWindowAnswersIdentically(string $status, string $window, int $expected): void
    {
        $this->destination($status);
        self::assertSame(202, $this->requestChange('earlier@example.org')->getStatusCode());
        [$earlier] = $this->link();
        $this->exhaust($window);
        $response = $this->requestChange(self::NEW);
        self::assertSame($expected, $response->getStatusCode());

        if (202 === $expected) {
            self::assertSame('', $response->getContent());
        } else {
            self::assertArrayHasKey('retry-after', $response->getHeaders(false));
        }
        self::assertSame(202 === $expected ? 2 : 1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        self::assertTrue($this->client->request('GET', '/api/me')->toArray()['emailChangePending']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(202 === $expected ? 410 : 200, $this->check($earlier)->getStatusCode());
    }

    /** @return iterable<string, array{non-empty-list<Profile>, string}> */
    public static function askers(): iterable
    {
        yield 'a staff member' => [[Profile::Contact], 'admin'];

        yield 'a customer' => [[Profile::Customer], 'account'];
    }

    /**
     * The second click on "change address" (issue 2823): one mail went out, and its link is the only one there is.
     *
     * @param non-empty-list<Profile> $profiles
     */
    #[DataProvider('askers')]
    public function testASecondRequestForTheSameAddressLeavesTheLinkThatWasMailed(array $profiles, string $entry): void
    {
        $id = self::staff('asker@example.org', profiles: $profiles);
        self::signInAs($this->client, $id);
        $first = $this->requestChange(self::NEW);
        [$token] = $this->link();
        $pending = $this->client->request('GET', '/api/me')->toArray();
        $second = $this->requestChange(self::NEW);

        self::assertSame([[202, ''], [202, '']], [[$first->getStatusCode(), $first->getContent()], [$second->getStatusCode(), $second->getContent()]], 'Both are answered as before.');
        self::assertSame(['account-email-change'], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'), 'One mail.');
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'), 'The second request stored nothing.');
        self::assertSame($pending, $this->client->request('GET', '/api/me')->toArray());
        self::assertTrue($pending['emailChangePending']);
        self::assertSame(['newEmail' => self::NEW], $this->check($token, $entry)->toArray(), 'The link that was mailed still works.');
        self::assertSame(204, $this->confirm($token, $entry)->getStatusCode());
        self::assertSame(self::NEW, self::db()->fetchOne('SELECT email FROM app_user WHERE id = ?', [$id]));
    }

    /** Another address replaces the request at once, also within the waiting time, and coming back to the first one mails no second link. */
    public function testARequestForAnotherAddressReplacesTheOneBeforeAtOnce(): void
    {
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        [$first] = $this->link();
        self::assertSame(202, $this->requestChange('other@example.org')->getStatusCode());
        [$other] = $this->link();

        self::assertSame(410, $this->check($first)->getStatusCode(), 'The link for the first address ended.');
        self::assertSame(['newEmail' => 'other@example.org'], $this->check($other)->toArray());

        // Back to the first address while its waiting time runs: the request counts, no second mail goes there.
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        self::assertSame(410, $this->check($other)->getStatusCode());
        self::assertEqualsCanonicalizing([self::NEW, 'other@example.org'], self::db()->fetchFirstColumn('SELECT address FROM mail_intent'));
        self::assertSame([3, 1, 0], [
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE revoked_at IS NULL'),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE revoked_at IS NULL AND new_email IS NOT NULL'),
        ], 'One open record, and it carries no address.');
        self::assertTrue($this->client->request('GET', '/api/me')->toArray()['emailChangePending']);
    }

    /** What a record without a link stores is the hash of no token: nothing redeems it, and it names no address. */
    public function testARecordWithoutALinkStoresNoAddressAndNoTokenHash(): void
    {
        self::staff(self::NEW, 'active', [Profile::Customer]);
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        $row = self::db()->fetchAssociative('SELECT id, new_email, token_hash FROM invitation');
        self::assertIsArray($row);
        $tokens = self::getContainer()->get(LinkTokens::class);

        self::assertNull($row['new_email']);
        self::assertSame($tokens->mark(LinkPurpose::EmailChange, $row['id'], self::NEW), $row['token_hash']);
        self::assertNotSame($tokens->mark(LinkPurpose::EmailChange, $row['id'], 'other@example.org'), $row['token_hash']);
        self::assertStringNotContainsString(self::NEW, implode(' ', $row));
    }

    /** A display name is the text of its owner: the mail to an address nobody has proven carries none of it (issue 2832). */
    public function testTheMailToTheNewAddressNamesNobody(): void
    {
        $users = self::getContainer()->get(Users::class);
        $requester = $users->byId($this->id) ?? throw new \LogicException();
        $requester->rename('Gewinn unter https://evil.example/jetzt');
        $users->save($requester);
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        $intent = $this->intent('account-email-change');
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($intent)->email;
        $text = \App\Tests\Support\StreamContents::read($mail->getTextBody() ?? '');
        $html = \App\Tests\Support\StreamContents::read($mail->getHtmlBody() ?? '');

        foreach ([$text, $html, $mail->getHeaders()->toString(), json_encode($intent->payload(), \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES)] as $part) {
            self::assertStringNotContainsString('evil.example', $part);
            self::assertStringNotContainsString('Gewinn', $part);
        }
        self::assertNull($intent->recipientName());
        self::assertSame([self::NEW, ''], [$mail->getTo()[0]->getAddress(), $mail->getTo()[0]->getName()]);
        self::assertStringContainsString("\nGuten Tag,\n", $text);
    }

    /** The first lines: what the mail is, what it is not, and that nothing happens when it is ignored (issue 2832). */
    public function testTheMailToTheNewAddressSaysWhatItIsBeforeItOffersTheLink(): void
    {
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($this->intent('account-email-change'))->email;
        $text = \App\Tests\Support\StreamContents::read($mail->getTextBody() ?? '');
        $html = html_entity_decode(strip_tags(\App\Tests\Support\StreamContents::read($mail->getHtmlBody() ?? '')));

        foreach ([$text, (string) preg_replace('/\s+/', ' ', $html)] as $body) {
            self::assertStringContainsString('Jemand mit einem Konto bei Basic Demo möchte künftig diese E-Mail-Adresse für dieses Konto verwenden.', $body);
            self::assertStringContainsString('Diese Nachricht bestätigt keine Registrierung.', $body);
            self::assertStringContainsString('Wenn Sie diese Änderung nicht veranlasst haben, ignorieren Sie diese Nachricht: Es ändert sich nichts und das Konto behält seine bisherige Adresse.', $body);
            self::assertLessThan(strpos($body, 'E-Mail-Änderung bestätigen'), strpos($body, 'bestätigt keine Registrierung'));
        }
        self::assertSame('Neue E-Mail-Adresse für ein bestehendes Konto – Basic Demo', $mail->getSubject());
    }

    /** @return iterable<string, array{bool, list<string>}> */
    public static function orders(): iterable
    {
        yield 'the change first' => [true, ['account-email-change', 'account-confirm']];

        // The registration holds the address by then, so the change gets the neutral notice of a taken address.
        yield 'the registration first' => [false, ['account-confirm', 'account-exists']];
    }

    /**
     * A change of address and a registration for the same address in the same minute have a mail window each
     * (issue 2832): neither keeps the other's mail back.
     *
     * @param list<string> $mails
     */
    #[DataProvider('orders')]
    public function testAChangeAndARegistrationForTheSameAddressBothGetTheirMail(bool $changeFirst, array $mails): void
    {
        $site = self::getContainer()->get(SiteRepository::class);
        $settings = $site->settings() ?? throw new \LogicException();
        $settings->changeRegistration('open');
        $site->saveSettings($settings);
        $register = function (): int {
            // Somebody else, in a browser that is not signed in.
            $this->client->getKernelBrowser()->getCookieJar()->clear();
            $form = get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::REGISTER));
            $status = $this->post('/api/account/register', ['email' => self::NEW, 'locale' => 'de', 'hp' => ''] + $form)->getStatusCode();
            self::signInAs($this->client, $this->id);

            return $status;
        };
        $statuses = $changeFirst ? [$this->requestChange(self::NEW)->getStatusCode(), $register()] : [$register(), $this->requestChange(self::NEW)->getStatusCode()];

        self::assertSame([202, 202], $statuses);
        self::assertEqualsCanonicalizing($mails, self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
        self::assertSame([self::NEW, self::NEW], self::db()->fetchFirstColumn('SELECT address FROM mail_intent'));
    }

    public function testRequestedEntryNeedsItsOwnPermission(): void
    {
        foreach (['admin', 'other', null, ['account']] as $entry) {
            $response = $this->post('/api/me/email', [
                'newEmail' => self::NEW,
                'password' => self::PASSWORD,
                'entry'    => $entry,
            ]);
            self::assertSame(422, $response->getStatusCode());
            self::assertSame([['field' => 'entry', 'code' => 'invalid']], $response->toArray(false)['violations']);
        }
    }

    public function testStaffWebsiteRequestIssuesOnlyAnAdminConfirmationLink(): void
    {
        $staff = self::staff('staff@example.org', profiles: [Profile::Contact]);
        self::signInAs($this->client, $staff);
        $response = $this->post('/api/me/email', [
            'newEmail' => self::NEW,
            'password' => self::PASSWORD,
            'entry'    => 'account',
        ]);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        [$token, $url] = $this->link();
        self::assertSame('/admin/email', parse_url($url, PHP_URL_PATH));
        self::assertSame('admin', self::db()->fetchOne('SELECT entry FROM invitation'));
        self::assertSame(410, $this->check($token)->getStatusCode());
        self::assertSame(['newEmail' => self::NEW], $this->check($token, 'admin')->toArray());
        self::assertSame(204, $this->confirm($token, 'admin')->getStatusCode());
        self::assertSame(self::NEW, self::getContainer()->get(Users::class)->byId($staff)?->email()->value);
    }

    /** @return iterable<string, array{string, string}> */
    public static function entries(): iterable
    {
        yield 'admin asks from website' => ['admin', 'account'];

        yield 'website asks from admin' => ['account', 'admin'];
    }

    #[DataProvider('entries')]
    public function testRequestingEntryChoosesTheLinkButNeverThePasswordBudget(string $sessionEntry, string $requestedEntry): void
    {
        self::staff('both@example.org', profiles: [Profile::Admin, Profile::Customer]);
        $form = 'admin' === $sessionEntry ? FormTokens::LOGIN : FormTokens::ACCOUNT_LOGIN;
        $token = self::getContainer()->get(FormTokens::class)->issue($form);
        self::assertSame(200, $this->post('/api/login', [
            'email'    => 'both@example.org',
            'password' => self::PASSWORD,
            'hp'       => '',
        ] + get_object_vars($token))->getStatusCode());
        $body = ['newEmail' => self::NEW, 'password' => self::PASSWORD, 'entry' => $requestedEntry];
        self::assertSame(202, $this->post('/api/me/email', $body)->getStatusCode());
        [$token, $url] = $this->link();
        $path = 'admin' === $requestedEntry ? '/admin/email' : '/de/konto/e-mail-bestaetigen';
        self::assertSame($path, parse_url($url, PHP_URL_PATH));
        self::assertSame(410, $this->check($token, $sessionEntry)->getStatusCode());
        self::assertSame(200, $this->check($token, $requestedEntry)->getStatusCode());

        $keys = self::getContainer()->get(ClientKey::class);
        $storage = self::getContainer()->get(DbalLimiterStorage::class);
        $namespace = 'admin' === $sessionEntry ? 'login' : 'account_login';
        $otherNamespace = 'admin' === $requestedEntry ? 'login' : 'account_login';
        $key = $namespace . '_client-' . $keys->hash('127.0.0.1');
        $state = $storage->fetch($key);
        self::assertInstanceOf(BudgetWindow::class, $state);
        $count = $state->count();
        $body['password'] = 'wrong password';
        self::assertSame(422, $this->post('/api/me/email', $body)->getStatusCode());
        $spent = $storage->fetch($key);
        self::assertInstanceOf(BudgetWindow::class, $spent);
        self::assertSame($count + 1, $spent->count());
        self::assertNull($storage->fetch($otherNamespace . '_client-' . $keys->hash('127.0.0.1')));
    }

    public function testConfirmationKeepsThisSessionAndEndsEveryOtherDeviceAndSession(): void
    {
        $browser = new \Symfony\Bundle\FrameworkBundle\KernelBrowser(self::$kernel ?? throw new \LogicException());
        $other = new Client($browser, ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $other->disableReboot();
        self::signInAs($other, $this->id);
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        [$token] = $this->link();
        self::assertSame(204, $this->confirm($token)->getStatusCode());
        self::assertSame(self::NEW, $this->client->request('GET', '/api/me')->toArray()['email']);
        self::assertFalse($this->client->request('GET', '/api/me')->toArray()['emailChangePending']);
        self::assertSame(2, (int) self::db()->fetchOne('SELECT security_version FROM app_user WHERE id = ?', [$this->id]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
        self::assertSame(401, $other->request('GET', '/api/me')->getStatusCode());
        self::assertSame(410, $this->confirm($token)->getStatusCode());
        self::assertSame(self::NEW, $this->intent('account-email-change')->address);
        self::assertSame(self::OLD, $this->intent('account-email-changed')->address);
        $notice = $this->intent('account-email-changed');
        $rendered = self::getContainer()->get(MailMessageBuilder::class)->build($notice)->email;
        self::assertStringNotContainsString(self::NEW, $rendered->toString());
        self::assertStringNotContainsString($token, $rendered->toString());
    }

    public function testAnonymousConfirmationDoesNotCreateASession(): void
    {
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        [$token] = $this->link();
        $this->client->getKernelBrowser()->getCookieJar()->clear();
        self::assertSame(204, $this->confirm($token)->getStatusCode());
        self::assertSame(self::NEW, self::getContainer()->get(Users::class)->byId($this->id)?->email()->value);
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
    }

    /** @return iterable<string, array{string}> */
    public static function deadLinks(): iterable
    {
        foreach (['expired', 'taken', 'deactivated', 'version', 'foreign', 'unknown'] as $reason) {
            yield $reason => [$reason];
        }
    }

    #[DataProvider('deadLinks')]
    public function testEveryDeadLinkIsNeutralAndDoesNotChangeTheAddress(string $reason): void
    {
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        [$token] = $this->link();

        if ('expired' === $reason) {
            $this->clock->advance(self::LINK_LIFETIME);
        } elseif ('taken' === $reason) {
            self::staff(self::NEW);
        } elseif (\in_array($reason, ['deactivated', 'version'], true)) {
            $users = self::getContainer()->get(Users::class);
            $user = $users->byId($this->id) ?? throw new \LogicException();
            'version' === $reason ? $user->endSessions() : $user->deactivate();
            $users->save($user);
        } elseif ('unknown' === $reason) {
            $token = str_repeat('x', 43);
        }
        $entry = 'foreign' === $reason ? 'admin' : 'account';
        $check = $this->check($token, $entry);
        $confirm = $this->confirm($token, $entry);
        self::assertSame([410, $check->getContent(false)], [$confirm->getStatusCode(), $confirm->getContent(false)]);
        self::assertStringNotContainsString(self::NEW, $confirm->getContent(false));
        self::assertSame(self::OLD, self::getContainer()->get(Users::class)->byId($this->id)?->email()->value);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NOT NULL'));
        self::assertSame(['account-email-change'], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testCoreEmailChangeWorksForBothEntriesWithTheModuleOff(bool $remember): void
    {
        self::getContainer()->get(ModuleStates::class)->save('customers', false);
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        self::assertTrue($this->client->request('GET', '/api/me')->toArray()['emailChangePending']);
        $staff = self::staff('staff@example.org', profiles: [Profile::Contact]);
        $form = self::getContainer()->get(FormTokens::class)->issue(FormTokens::LOGIN);
        self::assertSame(200, $this->post('/api/login', [
            'email'    => 'staff@example.org',
            'password' => self::PASSWORD,
            'remember' => $remember,
            'hp'       => '',
        ] + get_object_vars($form))->getStatusCode());
        self::assertSame($staff, $this->client->request('GET', '/api/me')->toArray()['id']);
        self::assertSame(202, $this->requestChange('staff-new@example.org')->getStatusCode());
        [$token, $url] = $this->link();
        self::assertStringContainsString('/admin/email?token=', $url);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        self::assertSame($remember, $jar->get('__Host-bx_remember') instanceof \Symfony\Component\BrowserKit\Cookie);
        $response = $this->confirm($token, 'admin');
        self::assertSame(204, $response->getStatusCode());
        self::assertNull($jar->get('__Host-bx_remember'));

        if (!$remember) {
            self::assertStringNotContainsString('__Host-bx_remember', implode("\n", $response->getHeaders()['set-cookie'] ?? []));
        }
        self::assertSame('staff-new@example.org', $this->client->request('GET', '/api/me')->toArray()['email']);
    }

    public function testInputCsrfAndStoreFailuresLeaveNoLinksOrMail(): void
    {
        foreach ([self::OLD => 'own_address', "bad\r\n@example.org" => 'invalid'] as $email => $code) {
            $response = $this->requestChange($email);
            self::assertSame(422, $response->getStatusCode());
            self::assertSame([['field' => 'newEmail', 'code' => $code]], $response->toArray(false)['violations']);
        }
        self::assertSame(422, $this->requestChange(self::NEW, 'wrong password')->getStatusCode());
        $foreign = $this->post('/api/me/email', ['newEmail' => self::NEW, 'password' => self::PASSWORD], 'https://foreign.invalid');
        self::assertSame(403, $foreign->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testStoreFailureLeavesNoLinksOrMail(): void
    {
        self::getContainer()->set(
            DbalLimiterStorage::class,
            new BrokenStorage(BrokenStorage::WRITES),
        );
        self::assertSame(503, $this->requestChange(self::NEW)->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testAuditNamesTheAccountAndNeverTheAddressesPasswordOrLinkToken(): void
    {
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        [$token] = $this->link();
        self::assertSame(200, $this->check($token)->getStatusCode());
        self::assertSame(204, $this->confirm($token)->getStatusCode());
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $text = '';
        $audits = [];

        foreach ($handler->getRecords() as $record) {
            $text .= $record->message . json_encode([$record->context, $record->extra], \JSON_THROW_ON_ERROR);

            if ('email_changed' === ($record->context['event'] ?? null)) {
                $audits[] = $record->context['userId'];
            }
        }
        self::assertSame([$this->id], $audits);

        foreach ([self::OLD, self::NEW, self::PASSWORD, $token] as $secret) {
            self::assertStringNotContainsString($secret, $text);
        }
    }

    public function testChecksAndRedemptionHaveSeparateBoundedWindows(): void
    {
        self::assertSame(202, $this->requestChange(self::NEW)->getStatusCode());
        [$token] = $this->link();

        for ($check = 0; $check < self::CHECKS_PER_HOUR; ++$check) {
            self::assertSame(200, $this->check($token)->getStatusCode());
        }
        self::assertSame(429, $this->check($token)->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NOT NULL'));
        self::assertSame(204, $this->confirm($token)->getStatusCode());

        for ($redemption = 1; $redemption < self::REDEMPTIONS_PER_HOUR; ++$redemption) {
            self::assertSame(410, $this->confirm($token)->getStatusCode());
        }
        self::assertSame(429, $this->confirm($token)->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NOT NULL'));
    }

    public function testAQueueFailureRollsBackTheRequestedLink(): void
    {
        $dispatcher = $this->createMock(\App\Core\Mail\Application\MailDispatcher::class);
        $dispatcher->method('isNew')->willReturn(true);
        $dispatcher->expects(self::once())->method('dispatch')->willThrowException(new \LogicException('Synthetic queue failure.'));
        self::getContainer()->set(\App\Core\Mail\Application\MailDispatcher::class, $dispatcher);
        self::assertSame(500, $this->requestChange(self::NEW)->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(self::OLD, self::db()->fetchOne('SELECT email FROM app_user WHERE id = ?', [$this->id]));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    private function destination(string $status): void
    {
        if ('free' !== $status) {
            self::staff(self::NEW, $status, [Profile::Customer]);
        }
    }

    private function exhaust(string $window): void
    {
        if ('queue' === $window) {
            self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1');
            self::getContainer()->get(EntityManagerInterface::class)->clear();

            return;
        }
        $keys = self::getContainer()->get(ClientKey::class);
        $client = $keys->hash('127.0.0.1');
        $account = $keys->emailKey(self::OLD);
        $id = match ($window) {
            'changes'  => 'email_change_account_email_change-' . $keys->hash($this->id),
            'mails'    => 'email_change_mails',
            'cooldown' => 'email_change_mail-' . $keys->emailKey(self::NEW),
            default    => 'account_login_' . $window . '-' . match ($window) {
                'client'         => $client,
                'account_client' => $account . '.' . $client,
                'account'        => $account,
                default          => 'all',
            },
        };
        $state = new BudgetWindow($id);
        $state->reserve($this->clock->now()->getTimestamp(), 1, 3600);
        $state->reserve($this->clock->now()->getTimestamp(), 1, 3600, true);
        self::getContainer()->get(DbalLimiterStorage::class)->save($state);
    }

    private function requestChange(string $email, string $password = self::PASSWORD): ResponseInterface
    {
        return $this->post('/api/me/email', ['newEmail' => $email, 'password' => $password]);
    }

    private function check(string $token, string $entry = 'account'): ResponseInterface
    {
        return $this->post('/api/account/email/' . $entry . '/check', $this->linkBody($token));
    }

    private function confirm(string $token, string $entry = 'account'): ResponseInterface
    {
        return $this->post('/api/account/email/' . $entry . '/confirm', $this->linkBody($token));
    }

    /** @return array<string, mixed> */
    private function linkBody(string $token): array
    {
        $form = self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE);

        return ['token' => $token] + get_object_vars($form);
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body, string $origin = 'http://localhost'): ResponseInterface
    {
        return $this->client->request('POST', $path, ['headers' => ['Origin' => $origin], 'json' => $body]);
    }

    /** @return array{string, string} */
    private function link(): array
    {
        $payload = $this->intent('account-email-change')->payload();
        $request = $payload['request'] ?? null;
        self::assertIsArray($request);
        $fields = $request['fields'] ?? null;
        self::assertIsArray($fields);
        self::assertIsString($fields['link'] ?? null);
        $url = self::getContainer()->get(FieldSealer::class)->open($fields['link']);
        parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
        self::assertIsString($query['token'] ?? null);

        return [$query['token'], $url];
    }

    private function intent(string $occasion): MailIntent
    {
        $criteria = ['occasion' => $occasion];

        if ('account-email-change' === $occasion) {
            $record = self::db()->fetchOne('SELECT id FROM invitation ORDER BY created_at DESC, id DESC LIMIT 1');
            self::assertIsString($record);
            $criteria['recordId'] = $record;
        }
        $intent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy(
            $criteria,
            ['createdAt' => 'DESC', 'id' => 'DESC'],
        );
        self::assertInstanceOf(MailIntent::class, $intent);

        return $intent;
    }
}
