<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Console;

use App\Core\Site\Application\DesignateHome;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Shows, clears or sets the designated home Page (`settings.home_page_id`, #1181). A build-out that moves its start page
 * from a managed Page to a project home code page clears the designation once on an existing database. Without an
 * option it prints the current designation; `--dry-run` prints before and after and writes nothing.
 */
#[AsCommand(name: 'app:settings:home', description: 'Show, clear (--clear) or set (--page <uuid>) the designated home Page (--dry-run shows the change).')]
final readonly class SettingsHomeCommand
{
    public function __construct(private DesignateHome $home)
    {
    }

    public function __invoke(
        OutputInterface $output,
        #[Option('Remove the home designation')]
        bool $clear = false,
        #[Option('Id of the managed Page to designate as home')]
        ?string $page = null,
        #[Option('Show the change and write nothing')]
        bool $dryRun = false,
    ): int {
        if ($clear && null !== $page) {
            $output->writeln('Use either --clear or --page, not both.');

            return Command::FAILURE;
        }
        $result = ($this->home)($clear, $page, $dryRun);

        if (DesignateHome::MISSING === $result['status']) {
            $output->writeln('No settings row yet: app:seed creates it. Nothing to change.');

            return Command::SUCCESS;
        }

        if (DesignateHome::UNKNOWN_PAGE === $result['status']) {
            $output->writeln(sprintf('Page %s does not exist or is not a managed Page; nothing was written.', $page));

            return Command::FAILURE;
        }
        $output->writeln('home: ' . $this->describe($result['from'], $result['fromPaths']));

        if (DesignateHome::SHOWN === $result['status']) {
            return Command::SUCCESS;
        }

        if (DesignateHome::UNCHANGED === $result['status']) {
            $output->writeln('Already so. Nothing to change.');

            return Command::SUCCESS;
        }
        $output->writeln('    -> ' . $this->describe($result['to'], $result['toPaths']));
        $output->writeln($dryRun ? 'Dry run: nothing was written.' : 'Settings row updated; no other field was touched.');

        return Command::SUCCESS;
    }

    /** @param array<string, string> $paths */
    private function describe(?string $id, array $paths): string
    {
        if (null === $id) {
            return 'none';
        }
        $list = [];

        foreach ($paths as $locale => $path) {
            $list[] = $locale . ':/' . $path;
        }

        return $id . ([] === $list ? '' : ' (' . implode(', ', $list) . ')');
    }
}
