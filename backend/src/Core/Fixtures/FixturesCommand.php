<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Mail\Application\SeedSinkMailAccount;
use App\Core\Shared\Application\Records\FreshInstallation;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Exception\MissingInputException;
use Symfony\Component\Console\Input\ArgvInput;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\StreamableInputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

#[AsCommand(name: 'app:fixtures', description: 'Explicitly import a fictional demo set once per database; --overwrite restores a data set and keeps everything that is not part of it.')]
final readonly class FixturesCommand
{
    public function __construct(
        private BlogDemo $blog,
        private FixtureSafety $safety,
        private DemoBackup $backups,
        private SetDemo $sets,
        private SeedSinkMailAccount $sinkAccount,
        private FixtureStatistics $statistics,
        private FreshInstallation $fresh,
        private ?FixtureQueryLog $queries = null,
    ) {
    }

    public function __invoke(
        InputInterface $input,
        OutputInterface $output,
        #[Argument(description: 'Fixture set: demo (the blog demo) or a data set under fixtures/project/ (build-out) or fixtures/demo/ (starter), for example web-agency.')]
        string $set,
        #[Option('Explicitly confirm the import without an interactive prompt.')]
        bool $force = false,
        #[Option('Replace set records and declared content settings; accounts and everything else stay.')]
        bool $overwrite = false,
        #[Option('Load the content set without sample records when preparing a records import.')]
        bool $noActivity = false,
        #[Option('Wait for bin/fixtures.sh to guard the deployed stack before writing.')]
        bool $stackGuard = false,
    ): int {
        if ('demo' !== $set && !$this->sets->known($set)) {
            $output->writeln('Unknown fixture set; use demo or a data set under fixtures/project/ or fixtures/demo/.');

            return Command::INVALID;
        }

        if ($noActivity && 'demo' === $set) {
            $output->writeln('--no-activity applies to data sets only.');

            return Command::INVALID;
        }

        if ($overwrite && 'demo' === $set) {
            $output->writeln('--overwrite applies to data sets only; the blog demo is imported once per database.');

            return Command::INVALID;
        }

        if ('demo' !== $set && $this->sets->shadows($set)) {
            $output->writeln(sprintf('Note: the project set %s (fixtures/project/) takes precedence over the starter demo set of the same name.', $set));
        }
        $state = $this->safety->inspect();

        $output->writeln(sprintf('Symfony runtime: %s; database: %s; detected content: %s', $state['environment'], $state['database'], json_encode($state['counts'], \JSON_THROW_ON_ERROR)), OutputInterface::OUTPUT_RAW);

        if ('prod' === $state['environment']) {
            $output->writeln('Warning: this runtime uses production configuration; fixture imports require explicit confirmation.');

            if (!$force) {
                $output->writeln('Production imports require the explicit --force flag.');

                return Command::FAILURE;
            }
        }

        if ($state['backupRequired']) {
            $output->writeln('Backup directory: backend/var/data/backups (persistent data).');
        }
        $confirmed = $force;

        if (!$confirmed && $input->isInteractive() && $stackGuard) {
            $confirmed = $this->hostReply($input, $output, 'confirm', 'confirm ' . $state['environment']);
        } elseif (!$confirmed && $input->isInteractive() && (!($input instanceof ArgvInput) || stream_isatty(\STDIN))) {
            try {
                $confirmed = $state['environment'] === new SymfonyStyle($input, $output)->ask('Type the environment name to confirm the demo import');
            } catch (MissingInputException) {
                $confirmed = false;
            }
        }

        if (!$confirmed) {
            $output->writeln('Import not confirmed. Non-interactive use requires --force.');

            return Command::FAILURE;
        }

        if ($state['backupRequired']) {
            try {
                $backup = $this->backups->create($state['engine'], $state['database']);
            } catch (DemoBackupFailed $failure) {
                $output->writeln('Backup failed; no demo data was imported. Cause: ' . $failure->cause . '. Check database connectivity and the private backup directory.');

                return Command::FAILURE;
            } catch (\RuntimeException) {
                $output->writeln('Backup failed; no demo data was imported. Check database connectivity and the private backup directory.');

                return Command::FAILURE;
            }
            $output->writeln('Backup: ' . $backup, OutputInterface::OUTPUT_RAW);
        } else {
            $output->writeln('Empty database: no backup needed.');
        }

        if ($stackGuard && !$this->hostReply($input, $output, 'ready', 'guarded')) {
            $output->writeln('The host did not confirm the stack guard. No import started.');

            return Command::FAILURE;
        }

        return $this->fresh->write(fn (): int => 'demo' === $set ? $this->loadBlog($output) : $this->load($output, $set, $overwrite, $noActivity));
    }

    private function hostReply(InputInterface $input, OutputInterface $output, string $request, string $expected): bool
    {
        if ($output->isSilent()) {
            return false;
        }
        $output->writeln('fixture: ' . $request, OutputInterface::VERBOSITY_QUIET|OutputInterface::OUTPUT_RAW);
        $stream = $input instanceof StreamableInputInterface ? $input->getStream() : null;

        return $expected . "\n" === fgets($stream ?? \STDIN);
    }

    private function loadBlog(OutputInterface $output): int
    {
        $loaded = $this->import($this->blog->load(...));
        $output->writeln($loaded
            ? 'Blog demo imported. Missing fixture images use placeholders.'
            : 'Blog demo already imported; operator changes preserved.');
        $this->provisionSink($output);
        $this->statistics->analyze();

        return Command::SUCCESS;
    }

    private function load(OutputInterface $output, string $set, bool $overwrite, bool $noActivity): int
    {
        try {
            $result = $this->import(fn (): string => $this->sets->load($set, $overwrite, $noActivity));

            foreach ($this->sets->notices($set) as $notice) {
                $output->writeln($notice, OutputInterface::OUTPUT_RAW);
            }
        } catch (\RuntimeException $error) {
            $output->writeln('Demo set not imported: ' . $error->getMessage());

            if (null !== ($cause = DemoSetFailure::cause($error))) {
                $output->writeln('Cause: ' . $cause . '. Nothing is lost; run the import again (with --overwrite when it names records that exist without a completed import).');
            }

            return Command::FAILURE;
        }
        $this->provisionSink($output);
        $this->statistics->analyze();
        $output->writeln(match ($result) {
            'unchanged' => sprintf('Demo set %s is already imported; nothing changed. Use --overwrite to restore it.', $set),
            'replaced'  => sprintf('Demo set %s restored, including declared content settings; accounts and other content were not touched.', $set),
            default     => sprintf('Demo set %s imported.', $set),
        });

        return Command::SUCCESS;
    }

    /**
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T
     */
    private function import(callable $work): mixed
    {
        return $this->queries instanceof FixtureQueryLog ? $this->queries->withoutQueries($work) : $work();
    }

    /** The dev/stage sink account is a convenience: a failure never fails an import that already succeeded. */
    private function provisionSink(OutputInterface $output): void
    {
        try {
            $this->sinkAccount->seed();
        } catch (\Throwable) {
            $output->writeln('Newsletter sink mail account not provisioned; run app:seed to retry.');
        }
    }
}
