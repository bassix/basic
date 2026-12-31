<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Console;

use App\Core\Site\Application\ResetStarterTheme;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Sets the theme seeds of the existing settings row back to NULL where they still equal the exact starter defaults the
 * seeder wrote before #1143 (`#0f766e`, `#b45309`, `#4f46e5`), so the design tokens of the build-out apply on the site and
 * in mails. A seed with any other value (an operator's choice) and every other field stay; `--dry-run` writes nothing.
 */
#[AsCommand(name: 'app:settings:reset-starter-theme', description: 'Reset theme seeds that still equal the old starter defaults to NULL (design tokens apply; chosen colours stay; --dry-run shows the change).')]
final readonly class ResetStarterThemeCommand
{
    public function __construct(private ResetStarterTheme $reset)
    {
    }

    public function __invoke(
        OutputInterface $output,
        #[Option('Show the change and write nothing')]
        bool $dryRun = false,
    ): int {
        $result = ($this->reset)($dryRun);

        if (ResetStarterTheme::MISSING === $result['status']) {
            $output->writeln('No settings row yet: app:seed creates it without theme seeds. Nothing to reset.');

            return Command::SUCCESS;
        }

        if (ResetStarterTheme::UNCHANGED === $result['status']) {
            $output->writeln('No theme seed equals a starter default. Nothing to reset.');

            return Command::SUCCESS;
        }

        foreach ($result['reset'] as $name) {
            $output->writeln(sprintf('theme seed %s: %s -> NULL', $name, ResetStarterTheme::STARTER_SEEDS[$name]));
        }
        $output->writeln($dryRun ? 'Dry run: nothing was written.' : 'Settings row updated; no other field was touched.');

        return Command::SUCCESS;
    }
}
