<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\Trees;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'tree:check', description: 'Check tree adjacency, order and nested-set positions without modifying data.')]
final readonly class TreeCheckCommand
{
    public function __construct(private Trees $trees)
    {
    }

    public function __invoke(OutputInterface $output, #[Argument('Check one tree, or all trees when omitted.')] ?string $key = null): int
    {
        $valid = true;

        try {
            foreach (null === $key ? $this->trees->keys() : [$key] as $tree) {
                $errors = $this->trees->check($tree);
                $valid = $valid && [] === $errors;
                $output->writeln($tree . ': ' . ([] === $errors ? 'OK' : implode('; ', $errors)), OutputInterface::OUTPUT_RAW);
            }
        } catch (\InvalidArgumentException|\DomainException $error) {
            $output->writeln($error->getMessage(), OutputInterface::OUTPUT_RAW);

            return Command::FAILURE;
        }

        return $valid ? Command::SUCCESS : Command::FAILURE;
    }
}
