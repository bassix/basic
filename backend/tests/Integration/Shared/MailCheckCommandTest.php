<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\MailboxRequirements;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;

/** R-95-54: app:mail:check names the variable on failure and never prints the DSN. */
#[Group('critical')]
final class MailCheckCommandTest extends KernelTestCase
{
    public function testAMalformedCredentialKeyFailsTheCheckWithoutPrintingIt(): void
    {
        $_ENV['SECRETS_KEY'] = $_SERVER['SECRETS_KEY'] = 'canary-not-base64-32-bytes';

        try {
            $tester = new CommandTester(new Application(self::bootKernel())->find('app:mail:check'));
            self::assertSame(1, $tester->execute([]));
            self::assertStringContainsString('SECRETS_KEY must be 32 bytes Base64', $tester->getDisplay());
            self::assertStringNotContainsString('canary', $tester->getDisplay());
        } finally {
            unset($_ENV['SECRETS_KEY'], $_SERVER['SECRETS_KEY']);
            self::ensureKernelShutdown();
        }
    }

    /**
     * @param list<string>      $here
     * @param list<string>|null $web
     */
    #[TestWith([[], null, 'IMAP on the command line (worker): OK.', 'not known yet. Open E-mail > Settings and choose Verify IMAP'])]
    #[TestWith([['pcntl', 'proc_open'], [], 'missing pcntl, proc_open. Take proc_open out of disable_functions of the command line PHP. Load pcntl in the command line PHP, with none of its functions in disable_functions.', 'OK, last used 2031-03-04 10:00 UTC.'])]
    #[TestWith([['posix'], ['proc_close'], 'missing posix. Load posix in the command line PHP, with none of its functions in disable_functions.', 'missing proc_close (2031-03-04 10:00 UTC). Take proc_close out of disable_functions of the PHP of the web server (PHP-FPM).'])]
    #[TestWith([['imap_reopen', 'usleep'], ['getmypid (PHP CLI)', 'stream_select (PHP CLI)'], 'missing imap_reopen, usleep. Take imap_reopen, usleep out of disable_functions of the command line PHP.', 'missing getmypid (PHP CLI), stream_select (PHP CLI) (2031-03-04 10:00 UTC). Take getmypid, stream_select out of disable_functions of the command line PHP.'])]
    #[TestWith([[], ['stream_select'], 'OK.', 'Take stream_select out of disable_functions of the PHP of the web server (PHP-FPM).'])]
    #[TestWith([[], ['php'], 'OK.', 'missing php (2031-03-04 10:00 UTC). Name the command line program of PHP 8.5 in PHP_CLI_PATH'])]
    public function testItNamesWhatAMailboxNeedsWithoutStoppingTheWorker(array $here, ?array $web, string $line, string $last): void
    {
        $kernel = self::bootKernel();
        $mailbox = self::createStub(MailboxRequirements::class);
        $mailbox->method('missingHere')->willReturn($here);
        $mailbox->method('lastInWeb')->willReturn(null === $web ? null : ['at' => new \DateTimeImmutable('2031-03-04T10:00:00Z'), 'missing' => $web]);
        self::getContainer()->set(MailboxRequirements::class, $mailbox);
        $tester = new CommandTester(new Application($kernel)->find('app:mail:check'));

        self::assertSame(0, $tester->execute([]));
        self::assertStringContainsString($line, $tester->getDisplay());
        self::assertStringContainsString($last, $tester->getDisplay());
        self::assertSame(0, $tester->execute(['--environment-only' => true]));
        self::assertStringNotContainsString('IMAP', $tester->getDisplay(), 'make doctor checks the extensions itself.');
    }

    public function testTheCheckPassesWithTheTestEnvironmentAndNamesAnInvalidVariable(): void
    {
        $tester = new CommandTester(new Application(self::bootKernel())->find('app:mail:check'));
        self::assertSame(0, $tester->execute([]));
        self::assertStringContainsString('Mail configuration OK', $tester->getDisplay());
        self::assertStringNotContainsString('null://', $tester->getDisplay());
        self::ensureKernelShutdown();

        // A claim timeout at the redelivery timeout (R-95-51) fails the check with the variable name and the limit.
        $_ENV['MAIL_CLAIM_TIMEOUT'] = $_SERVER['MAIL_CLAIM_TIMEOUT'] = '7200';
        $tester = new CommandTester(new Application(self::bootKernel())->find('app:mail:check'));
        self::assertSame(1, $tester->execute([]));
        self::assertStringContainsString('MAIL_CLAIM_TIMEOUT must stay below the Messenger redelivery timeout of 3600 s', $tester->getDisplay());
        self::ensureKernelShutdown();

        // Dotenv fills $_ENV and $_SERVER; the env placeholders read $_ENV first.
        $_ENV['MAIL_CLAIM_TIMEOUT'] = $_SERVER['MAIL_CLAIM_TIMEOUT'] = 'canary-not-a-number';
        $_ENV['MAILER_DSN'] = $_SERVER['MAILER_DSN'] = 'smtp://user:canary-secret@mail.example.org:587';

        try {
            $tester = new CommandTester(new Application(self::bootKernel())->find('app:mail:check'));
            self::assertSame(1, $tester->execute([]));
            self::assertStringContainsString('MAIL_CLAIM_TIMEOUT', $tester->getDisplay());
            self::assertStringNotContainsString('canary', $tester->getDisplay());
            self::ensureKernelShutdown();

            // A DSN the Mailer would reject (port out of range) fails the check without echoing host or credentials.
            $_ENV['MAIL_CLAIM_TIMEOUT'] = $_SERVER['MAIL_CLAIM_TIMEOUT'] = '600';
            $_ENV['MAILER_DSN'] = $_SERVER['MAILER_DSN'] = 'smtp://user:canary-secret@canary-host.invalid:99999';
            $tester = new CommandTester(new Application(self::bootKernel())->find('app:mail:check'));
            self::assertSame(1, $tester->execute([]));
            self::assertStringContainsString('MAILER_DSN', $tester->getDisplay());
            self::assertStringNotContainsString('canary', $tester->getDisplay());
            self::ensureKernelShutdown();

            // Factory failures outside the Mailer's exception hierarchy: the sendmail factory would echo the command, the
            // ESMTP factory raises a TypeError; both end as the fixed MAILER_DSN message.
            foreach (['sendmail://default?command=review-canary-secret', 'smtp://canary-host.invalid?source_ip[]=bad'] as $dsn) {
                $_ENV['MAILER_DSN'] = $_SERVER['MAILER_DSN'] = $dsn;
                $tester = new CommandTester(new Application(self::bootKernel())->find('app:mail:check'));
                self::assertSame(1, $tester->execute([]));
                self::assertStringContainsString('MAILER_DSN', $tester->getDisplay());
                self::assertStringNotContainsString('canary', $tester->getDisplay());
                self::ensureKernelShutdown();
            }
        } finally {
            $_ENV['MAIL_CLAIM_TIMEOUT'] = $_SERVER['MAIL_CLAIM_TIMEOUT'] = '600';
            $_ENV['MAILER_DSN'] = $_SERVER['MAILER_DSN'] = 'null://null';
        }
    }
}
