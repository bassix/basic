<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Console;

use App\Core\Identity\Application\EnsureStaffAccount;
use App\Core\Identity\Application\InvalidAccountData;
use App\Core\Identity\Application\StaffAccountRefused;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Ensures one active staff account with the given profiles for a reserved fiction address (#941). It is meant to be called
 * by the QA registry helper (`mcr/tools/ensure-role-accounts.mjs`): the one output line is JSON, `{"status": ...}` plus the
 * generated `password` when one was created and `--show-password` was given (without it nothing is created), so the helper
 * can store it without it ever being printed to a terminal. In production mode it refuses unless `--confirm-non-production`
 * asserts a development or stage environment, or `--force-production` is given: the explicit opt-in of the fresh demo load
 * on production (`bin/demo.sh --fresh --force --with-accounts`), whose caller prints the password once and never stores it. The password it holds is passed on standard input (`--password-stdin`), never as an argument, and an account that works is
 * left alone. `app:admin:create` stays the way to the first personal admin.
 */
#[AsCommand(name: 'app:staff:ensure', description: 'Ensure one active staff account (reserved fiction address) with the given profiles; the result is one JSON line.')]
final readonly class EnsureStaffCommand
{
    /** @param resource|null $stdin standard input; a test hands in its own stream */
    public function __construct(private EnsureStaffAccount $ensure, #[Autowire('%kernel.environment%')] private string $environment, private mixed $stdin = null)
    {
    }

    /** @param list<string> $role */
    public function __invoke(
        OutputInterface $output,
        #[Argument('Reserved fiction address of the account, for example qa-editorial-dev@example.invalid')]
        string $email,
        #[Option('Role (profile) of the account: ROLE_ADMIN, ROLE_EDITORIAL or ROLE_CONTACT (repeat for several)')]
        array $role = [],
        #[Option('Read the password the caller holds from standard input and keep the account when it works')]
        bool $passwordStdin = false,
        #[Option('Bring an existing account that does not match back (new password, profiles, activation)')]
        bool $repair = false,
        #[Option('Print the generated password in the JSON line (the registry helper needs it; never use it on a shared terminal)')]
        bool $showPassword = false,
        #[Option('Assert that this production-mode build is a development or stage environment (the registry helper passes it for dev and stage only)')]
        bool $confirmNonProduction = false,
        #[Option('Allow the account in a production environment: only the fresh demo load with --force --with-accounts passes it')]
        bool $forceProduction = false,
        #[Option('Give an existing active account a new generated password (same user, profiles untouched); needs --show-password')]
        bool $rotate = false,
        #[Option('With --rotate: read the NEW password from standard input (the caller stored it first); nothing is generated or printed')]
        bool $newPasswordStdin = false,
        #[Option('Read-only: read a password from standard input and answer valid, invalid or missing; changes and creates nothing')]
        bool $checkPasswordStdin = false,
    ): int {
        if ('prod' === $this->environment && !$confirmNonProduction && !$forceProduction) {
            $output->writeln(json_encode(['status' => 'refused', 'reason' => 'This runtime is in production mode; role accounts are never created in production.'], \JSON_THROW_ON_ERROR), OutputInterface::OUTPUT_RAW);

            return Command::FAILURE;
        }

        try {
            if ($checkPasswordStdin) {
                if ($passwordStdin || $newPasswordStdin || $rotate || $repair) {
                    throw new StaffAccountRefused('--check-password-stdin is a read-only question and excludes the other modes.');
                }
                $candidate = rtrim((string) stream_get_contents($this->stdin ?? \STDIN), "\r\n");
                $output->writeln(json_encode($this->ensure->check($email, '' === $candidate ? null : $candidate), \JSON_THROW_ON_ERROR), OutputInterface::OUTPUT_RAW);

                return Command::SUCCESS;
            }

            if ($newPasswordStdin && (!$rotate || $passwordStdin)) {
                throw new StaffAccountRefused('--new-password-stdin needs --rotate and excludes --password-stdin.');
            }
            $known = $passwordStdin || $newPasswordStdin ? rtrim((string) stream_get_contents($this->stdin ?? \STDIN), "\r\n") : null;
            $result = ($this->ensure)($email, $role, $newPasswordStdin || '' === $known ? null : $known, $repair, $showPassword, $rotate, $newPasswordStdin ? $known : null);
        } catch (InvalidAccountData|StaffAccountRefused $exception) {
            $output->writeln(json_encode(['status' => 'refused', 'reason' => $exception->getMessage()], \JSON_THROW_ON_ERROR), OutputInterface::OUTPUT_RAW);

            return Command::FAILURE;
        }
        $output->writeln(json_encode($result, \JSON_THROW_ON_ERROR), OutputInterface::OUTPUT_RAW);

        return Command::SUCCESS;
    }
}
