<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Console;

use App\Core\Site\Application\SyncSettingsLocales;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Aligns the languages of the existing settings row with the parameters `app.default_locale` and `app.locales` (#1094).
 * The parameters seed only a fresh installation (`SettingsSeeder` never changes an existing row), so a build-out that
 * narrows its languages after the first `app:seed` runs this once. It touches `default_locale` and `locales` and nothing
 * else (not the site name, theme, switches or budgets), prints what it changes and, with `--dry-run`, writes nothing.
 */
#[AsCommand(name: 'app:settings:sync-locales', description: 'Apply app.default_locale and app.locales to the existing settings row (only these two fields; --dry-run shows the change).')]
final readonly class SyncSettingsLocalesCommand
{
    /** @param list<string> $locales */
    public function __construct(
        private SyncSettingsLocales $sync,
        #[Autowire('%app.default_locale%')]
        private string $defaultLocale,
        #[Autowire('%app.locales%')]
        private array $locales,
    ) {
    }

    public function __invoke(
        OutputInterface $output,
        #[Option('Show the change and write nothing')]
        bool $dryRun = false,
    ): int {
        $result = ($this->sync)($this->defaultLocale, $this->locales, $dryRun);
        ['from' => $from, 'to' => $to] = $result;

        if (SyncSettingsLocales::MISSING === $result['status']) {
            $output->writeln('No settings row yet: app:seed creates it from the configured languages. Nothing to sync.');

            return Command::SUCCESS;
        }

        if (SyncSettingsLocales::IN_SYNC === $result['status']) {
            $output->writeln(sprintf('Already in sync: default_locale %s, locales %s.', $to['default'], implode(',', $to['locales'])));

            return Command::SUCCESS;
        }
        $output->writeln(sprintf('default_locale: %s -> %s', $from['default'] ?? '', $to['default']));
        $output->writeln(sprintf('locales: %s -> %s', implode(',', $from['locales'] ?? []), implode(',', $to['locales'])));

        if (SyncSettingsLocales::INVALID === $result['status']) {
            $output->writeln('The configured languages are invalid (app.locales must be known languages and contain app.default_locale); nothing was written.');

            return Command::FAILURE;
        }
        $output->writeln($dryRun ? 'Dry run: nothing was written.' : 'Settings row updated; no other field was touched.');

        return Command::SUCCESS;
    }
}
