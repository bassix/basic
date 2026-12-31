<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Console;

use App\Core\Mail\Application\SeedSinkMailAccount;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/** The persona provisioning step (#1668, docs/docker.md): one fixed line, never a credential or an exception message. */
#[AsCommand(name: 'app:mail:sink-account', description: 'Point the untouched development sink account at the sink login and verify it; an operator account is kept.')]
final readonly class SinkMailAccountCommand
{
    public function __construct(private SeedSinkMailAccount $sink)
    {
    }

    public function __invoke(OutputInterface $output): int
    {
        try {
            $result = $this->sink->provision();
        } catch (\Throwable) {
            $output->writeln('Mail account step failed; nothing is printed about the cause. Run app:seed to retry.');

            return Command::FAILURE;
        }
        $smtp = $result['smtp'] ? 'SMTP verified' : 'SMTP not verified';
        $imap = match ($result['imap']) {
            true    => 'IMAP verified',
            false   => 'IMAP not verified',
            default => 'no IMAP',
        };

        if (SeedSinkMailAccount::KEPT === $result['account']) {
            $output->writeln(($result['operator'] ?? false) ? 'Mail account kept as it is: an operator created or changed it.'
                : 'Mail account kept as it is: it does not match the starter account of this environment.');

            if ($result['adminLogin'] ?? false) {
                // Its password is the operator's to keep in step: the set-up never opens or rewrites it.
                $output->writeln('It uses the Admin persona login: after a renewed mailbox password, enter it again under Settings, Mail account.');
            }

            if ($result['stale']) {
                $output->writeln('Its stored SMTP verification predates this sink and cannot be repeated; enter the Admin persona login under Settings, Mail account.');
            }

            return Command::SUCCESS;
        }

        if (SeedSinkMailAccount::NOT_APPLICABLE === $result['account']) {
            $output->writeln('Mail account: this environment has no sink account.');

            return Command::SUCCESS;
        }
        $login = $result['login'] ? 'the Admin persona login' : 'the anonymous sink';
        $output->writeln(match ($result['account']) {
            SeedSinkMailAccount::UNCHANGED => \sprintf('Mail account unchanged: %s (%s, %s); the Sent copy stays the operator\'s choice.', $login, $smtp, $imap),
            SeedSinkMailAccount::REPLACED  => \sprintf('Mail account set from the untouched anonymous sink account to %s (%s, %s); the Sent copy stays the operator\'s choice.', $login, $smtp, $imap),
            default                        => \sprintf('Mail account set to %s (%s, %s); the Sent copy stays the operator\'s choice.', $login, $smtp, $imap),
        });

        return $result['smtp'] && false !== $result['imap'] ? Command::SUCCESS : Command::FAILURE;
    }
}
