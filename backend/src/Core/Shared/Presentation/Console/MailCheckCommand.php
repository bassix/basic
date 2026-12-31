<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\InitialMailRecipients;
use App\Core\Shared\Application\MailAddressCheck;
use App\Core\Shared\Application\MailboxRequirements;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\OperatorMailCheck;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireServiceClosure;

/**
 * Validates the mail configuration (R-95-54) and names the offending variable on failure; the DSN and its credentials
 * are never printed. The worker entrypoint runs it in prod before consuming; `make doctor` and operators run it by hand.
 */
#[AsCommand(name: 'app:mail:check', description: 'Validate MAILER_DSN, the MAIL_* address roles and MAIL_CLAIM_TIMEOUT without printing values.')]
final class MailCheckCommand extends Command
{
    /** Every other name that a mailbox can lack is a function. */
    private const array EXTENSIONS = ['imap', 'pcntl', 'posix'];

    /** @param \Closure(): MailConfiguration $configuration */
    public function __construct(
        #[AutowireServiceClosure(MailConfiguration::class)]
        private readonly \Closure $configuration,
        private readonly OperatorMailCheck $operator,
        #[Autowire('%env(default:app.mail_runtime_default:DOCKER_MODE)%')]
        private readonly string $mode,
        #[Autowire('%env(default::SECRETS_KEY)%')]
        private readonly ?string $secretsKey = null,
        #[Autowire('%kernel.environment%')]
        private readonly string $environment = 'prod',
        private readonly InitialMailRecipients $initial = new InitialMailRecipients(),
        private readonly ?MailboxRequirements $mailbox = null,
    ) {
        parent::__construct();
        $this->addOption('environment-only', null, InputOption::VALUE_NONE, 'Check without a site database for doctor.');
        $this->addOption('worker-startup', null, InputOption::VALUE_NONE, 'Check stored routing when the worker starts before or after seeding.');
        $this->addOption('first-install', null, InputOption::VALUE_NONE, 'Require the initial contact and system recipients before seeding.');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        try {
            $configuration = ($this->configuration)();
        } catch (\InvalidArgumentException $exception) {
            $output->writeln('<error>Mail configuration invalid: ' . $exception->getMessage() . '</error>');

            return Command::FAILURE;
        }

        // The mail account credentials are sealed with SECRETS_KEY: production refuses to start sealing without a valid key.
        $key = '' === (string) $this->secretsKey ? '' : base64_decode((string) $this->secretsKey, true);

        if (('prod' === $this->environment || '' !== (string) $this->secretsKey) && (!\is_string($key) || SODIUM_CRYPTO_SECRETBOX_KEYBYTES !== \strlen($key))) {
            $output->writeln('<error>Mail configuration invalid: SECRETS_KEY must be 32 bytes Base64 and is required in prod (mail account credentials cannot be sealed without it).</error>');

            return Command::FAILURE;
        }

        if ('prod' === $this->environment && 'prod' === strtolower(trim($this->mode))) {
            $check = new MailAddressCheck();
            $check->inspect('MAIL_FROM_ADDRESS', [$configuration->fromAddress]);
            $check->inspect('MAIL_BOUNCE_ADDRESS', [$configuration->bounceAddress]);
            $check->inspect('MAIL_PUBLIC_REPLY_ADDRESS', [$configuration->publicReplyAddress]);

            if (true === $input->getOption('first-install')) {
                $this->initial->inspect($check);
            }

            $failed = $this->report($check, $output, false);

            if (true !== $input->getOption('environment-only')) {
                $first = true === $input->getOption('first-install');
                $worker = !$first && true === $input->getOption('worker-startup');
                $stored = new MailAddressCheck();

                try {
                    $this->operator->inspect($stored, $first || $worker);
                } catch (\Throwable) {
                    $output->writeln('<error>Mail configuration invalid: cannot read operator mail fields.</error>');

                    return Command::FAILURE;
                }
                $failed = $this->report($stored, $output, $worker) || $failed;
            }

            if ($failed) {
                return Command::FAILURE;
            }
        }
        $output->writeln(\sprintf('Mail configuration OK: transport %s, sender address set, claim timeout %d s.', '' === $configuration->scheme() ? 'none' : $configuration->scheme(), $configuration->claimTimeout));

        if (true !== $input->getOption('environment-only') && $this->mailbox instanceof MailboxRequirements) {
            $this->reportMailbox($this->mailbox, $output);
        }

        return Command::SUCCESS;
    }

    /** Only a notice: mails go out without IMAP; filing them in Sent and reading returned mails and answers does not work. */
    private function reportMailbox(MailboxRequirements $mailbox, OutputInterface $output): void
    {
        $missing = $mailbox->missingHere();
        $output->writeln([] === $missing ? 'IMAP on the command line (worker): OK.' : 'IMAP on the command line (worker): missing ' . implode(', ', $missing) . '. ' . $this->repair($missing, 'the command line PHP'));
        $web = $mailbox->lastInWeb();
        $output->writeln(match (true) {
            null === $web          => 'IMAP from the web server (Verify IMAP): not known yet. Open E-mail > Settings and choose Verify IMAP, then run this command again.',
            [] === $web['missing'] => 'IMAP from the web server (Verify IMAP): OK, last used ' . $web['at']->format('Y-m-d H:i') . ' UTC.',
            default                => 'IMAP from the web server (Verify IMAP): missing ' . implode(', ', $web['missing']) . ' (' . $web['at']->format('Y-m-d H:i') . ' UTC). ' . $this->repair($web['missing'], $this->ofCommandLine($web['missing'][0]) ? 'the command line PHP' : 'the PHP of the web server (PHP-FPM)'),
        });
    }

    /** The web itself needs functions only. An extension or a marked function is missing in the process that it started. */
    private function ofCommandLine(string $name): bool
    {
        return \in_array($name, self::EXTENSIONS, true) || str_ends_with($name, MailboxRequirements::COMMAND_LINE);
    }

    /** @param non-empty-list<string> $missing */
    private function repair(array $missing, string $where): string
    {
        if (\in_array('php', $missing, true)) {
            return 'Name the command line program of PHP 8.5 in PHP_CLI_PATH, for example /usr/bin/php8.5.';
        }
        $missing = str_replace(MailboxRequirements::COMMAND_LINE, '', $missing);
        $functions = array_diff($missing, self::EXTENSIONS);

        return implode(' ', array_filter([
            [] === $functions ? '' : 'Take ' . implode(', ', $functions) . ' out of disable_functions of ' . $where . '.',
            \count($functions) === \count($missing) ? '' : 'Load ' . implode(', ', array_diff($missing, $functions)) . ' in ' . $where . ', with none of its functions in disable_functions.',
        ], static fn (string $sentence): bool => '' !== $sentence));
    }

    private function report(MailAddressCheck $check, OutputInterface $output, bool $notice): bool
    {
        if ([] !== $check->test) {
            $output->writeln('Mail configuration notice: ' . implode(', ', array_keys($check->test)) . ' uses a .test domain.');
        }

        // Moderation falls back to contact. Password reset security notices have no fallback.
        $missingRequired = [] !== array_diff_key($check->missing, ['moderationRecipients' => true]);

        if ([] !== $check->missing) {
            $label = !$notice && $missingRequired ? 'invalid' : 'notice';
            $output->writeln('Mail configuration ' . $label . ': ' . implode(', ', array_keys($check->missing)) . ' missing recipients.');
        }

        if ([] !== $check->reserved) {
            $fields = implode(', ', array_keys($check->reserved));
            $output->writeln($notice ? "Mail configuration notice: $fields uses a reserved domain." : "<error>Mail configuration invalid: $fields uses a reserved domain.</error>");
        }

        return !$notice && ($missingRequired || [] !== $check->reserved);
    }
}
