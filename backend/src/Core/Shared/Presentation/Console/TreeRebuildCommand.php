<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\Trees;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'tree:rebuild', description: 'Rebuild nested-set positions from parent IDs and sibling order; refuse invalid adjacency.')]
final readonly class TreeRebuildCommand
{
    public function __construct(private Trees $trees)
    {
    }

    public function __invoke(OutputInterface $output, #[Argument('The exact tree key to repair.')] string $key): int
    {
        try {
            $count = $this->trees->rebuild($key);
        } catch (\InvalidArgumentException|\DomainException $error) {
            $output->writeln($error->getMessage(), OutputInterface::OUTPUT_RAW);

            return Command::FAILURE;
        }
        $output->writeln($key . ': rebuilt ' . $count . ' nodes.', OutputInterface::OUTPUT_RAW);

        return Command::SUCCESS;
    }
}
