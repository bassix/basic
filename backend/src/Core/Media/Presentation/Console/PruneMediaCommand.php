<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Console;

use App\Core\Media\Application\MediaStorageCheck;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

#[AsCommand(name: 'app:media:prune', description: 'Remove superseded private image originals.')]
final class PruneMediaCommand extends Command
{
    public function __construct(private readonly MediaStorageCheck $records, #[Autowire('%kernel.environment%')] private readonly string $environment)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('older-than', null, InputOption::VALUE_REQUIRED, 'Minimum days since replacement.', (string) MediaStorageCheck::RETENTION_DAYS)
            ->addOption('force', null, InputOption::VALUE_NONE, 'Allow deletion in prod.');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        if ('prod' === $this->environment && true !== $input->getOption('force')) {
            $output->writeln('<error>Pruning in prod needs --force.</error>');

            return Command::INVALID;
        }
        $days = $input->getOption('older-than');

        if (!is_string($days) || 1 !== preg_match('/^(?:0|[1-9][0-9]{0,8})$/D', $days)) {
            $output->writeln('<error>Use a nonnegative whole number of days (up to nine digits).</error>');

            return Command::INVALID;
        }
        $removed = $this->records->prune((int) $days);
        $output->writeln(sprintf('Removed %d original(s), %d bytes.', $removed['count'], $removed['bytes']));

        return Command::SUCCESS;
    }
}
