<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailSendingGate;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Infrastructure\Budget\MailBudget;
use App\Core\Mail\Infrastructure\Transport\DefaultMailSendingGate;
use App\Core\Newsletter\Application\NewsletterMailPolicy;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Site\Application\MailLimitsReader;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

#[Group('critical')]
final class DefaultMailSendingGateTest extends TestCase
{
    /** @return iterable<string, array{0:string,1:bool,2:bool,3:?string,4?:bool}> */
    public static function availability(): iterable
    {
        yield 'module off without account' => ['missing', false, false, MailSendingGate::MODULE_OFF, false];

        yield 'module off with ready account' => ['ready', false, false, MailSendingGate::MODULE_OFF, false];

        yield 'module off overrides pause and hold' => ['ready', true, true, MailSendingGate::MODULE_OFF, false];

        yield 'no account' => ['missing', false, false, MailSendingGate::NO_ACCOUNT];

        yield 'unverified account' => ['unverified', false, false, MailSendingGate::NO_ACCOUNT];

        yield 'verification without activation' => ['verified', false, false, MailSendingGate::NO_ACCOUNT];

        yield 'ready account' => ['ready', false, false, null];

        yield 'paused account' => ['ready', true, false, MailSendingGate::PAUSED];

        yield 'bounce safety hold' => ['ready', false, true, MailSendingGate::HELD];
    }

    #[DataProvider('availability')]
    public function testNewsletterStaysUnavailableUntilSendingIsReady(string $state, bool $paused, bool $held, ?string $reason, bool $active = true): void
    {
        $now = new \DateTimeImmutable('2031-03-01T00:00:00Z');
        $account = null;

        if ('missing' !== $state) {
            $account = MailAccount::create('Synthetic', '', ['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => '', 'password' => null], ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null], $now, 'admin');

            if ('ready' === $state) {
                $account->verifySmtpAtVersion(1, $account->smtpFingerprint());
            } elseif ('verified' === $state) {
                $account->markVerified('smtp');
            }
            $account->updatePolicy(1, 'allowed', 'none', '', $paused, [], $now, 'admin');
        }
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willReturn($account);
        $holds = self::createStub(BulkMailHolds::class);
        $holds->method('isHeld')->willReturn($held);
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn($active);
        $modules = new ModuleGate(ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', __FILE__ . '.absent'), $states, new NullLogger());
        $policy = new NewsletterMailPolicy($modules, self::createStub(\Symfony\Bundle\SecurityBundle\Security::class), $holds);
        $gate = new DefaultMailSendingGate($accounts, new MailBudget(self::createStub(MailLimitsReader::class)), $policy);
        self::assertSame($reason, $gate->blockedReason());
        self::assertSame(null === $reason, $gate->canSend());
    }
}
