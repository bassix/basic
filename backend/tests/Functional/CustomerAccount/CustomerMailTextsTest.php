<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StreamContents;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * Which text of the shared mail templates goes to whom (#2513): each mail is caused as in daily use, once for a customer
 * and once for staff, and read as text and as HTML. A customer never reads about staff or administrators.
 */
final class CustomerMailTextsTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string ADDRESS = 'carla@example.org';

    private const string TEAM = 'anna@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private MutableClock $clock;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        self::getContainer()->set(CustomerAccountPages::class, new CustomerAccountPages(true));
        self::customerAreaOn();
        self::registrationMode('invitation');
        self::db()->executeStatement("UPDATE settings SET timezone = 'Europe/Berlin'");
        self::signInAs($this->client, self::staff('operator@example.org'));
    }

    public function testTheInvitationOfACustomerSpeaksOfTheWebsite(): void
    {
        self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]]);
        $this->adminPost('/api/admin/users/invitations', ['email' => self::TEAM, 'profiles' => ['ROLE_EDITORIAL']]);
        $customer = $this->read(self::mailsOf('account-invitation'), self::ADDRESS);
        self::assertStringStartsWith('An account has been set up for you – ', $customer['subject']);
        $this->says($customer, 'With the account you sign in on our website and can see and change your own details there.');
        $this->says($customer, 'The link works once and is valid until 06.03.2031 11:00 (Europe/Berlin).');
        $this->says($customer, '/en/account/invitation?token=');
        $team = $this->read(self::mailsOf('invitation'), self::TEAM);
        self::assertStringNotContainsString('on our website', $team['text'] . $team['html']);
        self::assertStringContainsString('/admin/', $team['text']);
    }

    public function testAReactivatedCustomerIsSentToTheSignInOfTheWebsite(): void
    {
        $id = (string) self::customerWith(self::ADDRESS, 'deactivated')['customer'];
        self::staffPost($this->client, self::mainOf($id) . '/reactivate', ['version' => 1, 'notify' => true]);
        $this->adminPost('/api/admin/users/' . $this->team(self::TEAM, 'deactivated') . '/reactivate', ['notify' => true]);
        $customer = $this->read(self::mailsOf('account-reactivated'), self::ADDRESS);
        $team = $this->read(self::mailsOf('account-reactivated'), self::TEAM);

        foreach ([$customer, $team] as $mail) {
            $this->says($mail, 'is active again. You can sign in as before with your e-mail address and your password.');
        }
        $this->says($customer, '/en/account/sign-in');
        self::assertStringNotContainsString('/admin/', $customer['text'] . $customer['html']);
        $this->says($team, '/admin/login');
    }

    /** One text for both, with the link of their area and the minute it ends: an hour after the request, not after the mail. */
    public function testAResetLinkSaysWhenItEnds(): void
    {
        self::customerWith(self::ADDRESS);
        $this->team(self::TEAM);
        self::customerForgot($this->client, self::ADDRESS);
        self::handleResetRequests();
        $this->teamForgot(self::TEAM);
        $customer = $this->read(self::mailsOf('password-reset'), self::ADDRESS);
        $team = $this->read(self::mailsOf('password-reset'), self::TEAM);

        foreach ([$customer, $team] as $mail) {
            $this->says($mail, 'The link works once and is valid until 04.03.2031 12:00 (Europe/Berlin).');
        }
        self::assertStringNotContainsString('/admin/', $customer['text'] . $customer['html']);
        $this->says($team, '/admin/reset-password?token=');
    }

    /** A mail that waited in the queue while this version was installed does not name the time; it still goes out. */
    public function testAResetMailFromBeforeTheUpdateIsStillRendered(): void
    {
        self::customerWith(self::ADDRESS);
        self::customerForgot($this->client, self::ADDRESS);
        self::handleResetRequests();
        $payload = self::mailsOf('password-reset')[0]->payload();
        self::assertIsArray($payload['request'] ?? null);
        self::assertIsArray($payload['request']['fields'] ?? null);
        unset($payload['request']['fields']['expiresAt']);
        self::db()->executeStatement('UPDATE mail_intent SET payload = ?', [json_encode($payload, \JSON_THROW_ON_ERROR)]);
        $this->says($this->read(self::mailsOf('password-reset'), self::ADDRESS), 'The link works once.');
    }

    public function testTheNoticeOfANewPasswordNamesWhoHelps(): void
    {
        self::customerWith(self::ADDRESS);
        $this->team(self::TEAM);
        self::customerForgot($this->client, self::ADDRESS);
        self::handleResetRequests();
        $this->teamForgot(self::TEAM);
        [$first, $second] = self::mailsOf('password-reset');
        [$own, $teams] = self::ADDRESS === $first->address ? [$first, $second] : [$second, $first];
        self::assertSame(204, self::customerReset($this->client, self::tokenOf($own))->getStatusCode());
        self::assertSame(204, self::registrationPost($this->client, '/api/password/reset', 'reset', ['token' => self::tokenOf($teams), 'password' => self::NEW_CUSTOMER_PASSWORD])->getStatusCode());
        $customer = $this->read(self::mailsOf('password-reset-notice'), self::ADDRESS);
        $team = $this->read(self::mailsOf('password-reset-notice'), self::TEAM);
        $this->says($customer, 'has just been changed through the link from our mail.');
        self::assertStringNotContainsString('administrator', $customer['text'] . $customer['html']);
        $this->says($team, 'contact an administrator of');
    }

    /** The operator reads whether a customer or somebody of the team is meant, also for a customer of today. */
    public function testTheNoticeAboutRepeatedRequestsNamesTheKindOfAccount(): void
    {
        self::customerWith(self::ADDRESS);
        $this->team(self::TEAM);
        $this->team('today@example.org', profile: Profile::Customer);

        for ($i = 1; $i <= 3; ++$i) {
            self::customerForgot($this->client, self::ADDRESS, from: '203.0.113.' . $i);
            $this->teamForgot(self::TEAM, from: '203.0.113.' . $i);
            $this->teamForgot('today@example.org', 'account-forgot', '203.0.113.' . $i);
        }
        self::handleResetRequests();
        $notices = self::mailsOf('password-reset-requests');
        self::assertCount(3, $notices);

        foreach ([self::ADDRESS, 'today@example.org'] as $address) {
            $mail = $this->about($notices, $address);
            $this->says($mail, 'within 24 hours for the customer account');
            $this->says($mail, 'Open the customer under Customers in the admin area.');
            self::assertStringNotContainsString('staff account', $mail['text'] . $mail['html']);
        }
        $team = $this->about($notices, self::TEAM);
        $this->says($team, 'A password reset link for the staff account');
        self::assertStringNotContainsString('customer account', $team['text'] . $team['html']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** @param array<string, mixed> $body */
    private function adminPost(string $path, array $body): void
    {
        $response = $this->client->request('POST', $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => $body]);
        self::assertLessThan(300, $response->getStatusCode(), $response->getContent(false));
    }

    /** An account in `app_user` that reads English. */
    private function team(string $address, string $status = 'active', Profile $profile = Profile::Editorial): string
    {
        $id = self::staff($address, $status, [$profile]);
        self::db()->executeStatement("UPDATE app_user SET locale = 'en' WHERE id = ?", [$id]);

        return $id;
    }

    private function teamForgot(string $address, string $purpose = 'forgot', string $from = '198.51.100.7'): void
    {
        self::assertSame(202, self::registrationPost($this->client, '/api/password/forgot', $purpose, ['email' => $address], $from)->getStatusCode());
    }

    /**
     * @param list<MailIntent> $notices
     *
     * @return array{subject: string, text: string, html: string} the notice that names this address
     */
    private function about(array $notices, string $address): array
    {
        foreach ($notices as $notice) {
            $mail = $this->read([$notice], $notice->address);

            if (str_contains($mail['text'], $address)) {
                return $mail;
            }
        }
        self::fail('No notice names ' . $address . '.');
    }

    /**
     * @param list<MailIntent> $mails
     *
     * @return array{subject: string, text: string, html: string} the one mail to this address; white space as a reader sees it
     */
    private function read(array $mails, string $address): array
    {
        $own = array_values(array_filter($mails, static fn (MailIntent $mail): bool => $mail->address === $address));
        self::assertCount(1, $own, $address);
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($own[0])->email;
        $plain = static fn (string $text): string => (string) preg_replace('/\s+/', ' ', $text);
        $html = StreamContents::read($mail->getHtmlBody() ?? '');
        $links = implode(' ', array_map(static fn (\Dom\Element $link): string => (string) $link->getAttribute('href'), iterator_to_array(\Dom\HTMLDocument::createFromString($html)->querySelectorAll('a'))));

        return ['subject' => (string) $mail->getSubject(), 'text' => $plain(StreamContents::read($mail->getTextBody() ?? '')), 'html' => $plain((string) \Dom\HTMLDocument::createFromString($html)->body?->textContent) . ' ' . $links];
    }

    /** @param array{subject: string, text: string, html: string} $mail */
    private function says(array $mail, string $sentence): void
    {
        self::assertStringContainsString($sentence, $mail['text']);
        self::assertStringContainsString($sentence, $mail['html']);
    }
}
