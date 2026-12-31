<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Console;

use App\Core\CustomerAccount\Application\GrantCustomerAccount;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Gives a customer whom staff added in the administration a sign-in for the customer area (plan 31, section 17: a
 * seeded customer signs in on Dev). Until the invitation exists (#2513) nothing else creates a customer account. The
 * password comes on standard input, never as an argument; the one output line is JSON and names no address. The
 * command refuses where the customer area is not available, and in production mode unless
 * `--confirm-non-production` asserts a development or stage host.
 */
#[AsCommand(name: 'app:customer:grant-account', description: 'Give an existing customer a sign-in for the customer area; the password is read from standard input.')]
final readonly class GrantCustomerAccountCommand
{
    /** @param resource|null $stdin standard input; a test hands in its own stream */
    public function __construct(
        private GrantCustomerAccount $grant,
        private ModuleGate $modules,
        #[Autowire('%kernel.environment%')]
        private string $environment,
        private mixed $stdin = null,
    ) {
    }

    public function __invoke(
        OutputInterface $output,
        #[Argument('E-mail address of a customer whom staff added under Customers')]
        string $email,
        #[Option('Assert that this production-mode build is a development or stage environment')]
        bool $confirmNonProduction = false,
    ): int {
        $status = match (true) {
            !$this->modules->isAvailable(ModuleRegistry::CUSTOMER_ACCOUNT) => 'unavailable',
            'prod' === $this->environment && !$confirmNonProduction        => 'production',
            default                                                        => ($this->grant)($email, rtrim((string) stream_get_contents($this->stdin ?? \STDIN), "\r\n")),
        };
        $output->writeln(json_encode(['status' => $status], \JSON_THROW_ON_ERROR), OutputInterface::OUTPUT_RAW);

        return \in_array($status, ['created', 'updated'], true) ? Command::SUCCESS : Command::FAILURE;
    }
}
