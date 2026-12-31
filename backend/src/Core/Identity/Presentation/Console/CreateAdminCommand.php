<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Console;

use App\Core\Identity\Application\CreateAdmin;
use App\Core\Identity\Application\EmailAlreadyInUse;
use App\Core\Identity\Application\InvalidAccountData;
use App\Core\Identity\Application\StaffInvitations;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * The way to the first personal admin account (R-32-12): `active`, `ROLE_ADMIN`, and a generated password printed
 * exactly once on standard output. The password is never logged or stored in plain text; an existing address exits
 * non-zero and stays unchanged. With `--invite` the account is `pending` instead and gets the invitation mail of the
 * admins' flow (R-32-31); no password exists or is printed.
 */
#[AsCommand(name: 'app:admin:create', description: 'Create the first personal admin account: print its password once, or invite it by mail.')]
final readonly class CreateAdminCommand
{
    public function __construct(private CreateAdmin $createAdmin, private StaffInvitations $invitations)
    {
    }

    public function __invoke(
        OutputInterface $output,
        #[Argument('E-mail address of the admin')]
        string $email,
        #[Option('Invite the admin by mail instead of printing a password')]
        bool $invite = false,
    ): int {
        if ($invite) {
            return $this->invite($output, $email);
        }

        try {
            $password = ($this->createAdmin)($email);
        } catch (InvalidAccountData|EmailAlreadyInUse $exception) {
            $output->writeln('<error>' . $exception->getMessage() . '</error>');

            return Command::FAILURE;
        }
        $output->writeln('Admin account created. Password (shown only now, store it in a password manager):');
        $output->writeln($password, OutputInterface::OUTPUT_RAW);

        return Command::SUCCESS;
    }

    private function invite(OutputInterface $output, string $email): int
    {
        try {
            $this->invitations->invite(null, ['email' => $email, 'profiles' => ['ROLE_ADMIN']]);
        } catch (EmailAlreadyInUse $exception) {
            $output->writeln('<error>' . $exception->getMessage() . '</error>');

            return Command::FAILURE;
        } catch (Rejected $rejected) {
            $output->writeln(\sprintf('<error>%s</error>', Rejection::RateLimited === $rejected->reason ? \sprintf('The mail queue is full; try again in %d seconds.', $rejected->retryAfter) : 'The e-mail address is not valid.'));

            return Command::FAILURE;
        }
        $output->writeln('Admin account created as pending. The invitation mail is queued; the link is valid for 48 hours.');

        return Command::SUCCESS;
    }
}
