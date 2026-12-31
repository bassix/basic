<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Console;

use App\Core\Media\Application\MediaStorageCheck;
use App\Core\Media\Application\MediaWriteLock;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Compares the media volume with the database under the media write lock (docs/media.md, "Readable originals"). The
 * report names codes and asset IDs only, never paths or file contents. `--repair` rewrites records, renames a legacy
 * original, removes a stale tombstone and finishes an interrupted erasure; it never deletes a database row or a
 * directory that has no tombstone.
 */
#[AsCommand(name: 'app:media:storage-check', description: 'Compare media records, originals and tombstones with the database; --repair fixes what is safe to fix.')]
final class StorageCheckCommand extends Command
{
    public function __construct(private readonly MediaStorageCheck $records, private readonly MediaWriteLock $lock, #[Autowire('%kernel.environment%')] private readonly string $environment)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('repair', null, InputOption::VALUE_NONE, 'Rewrite records, rename legacy originals, finish tombstoned erasures.')
            ->addOption('verify-hashes', null, InputOption::VALUE_NONE, 'Also hash every original (reads the whole library).')
            ->addOption('force', null, InputOption::VALUE_NONE, 'Allow --repair in prod.');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $repair = true === $input->getOption('repair');

        if ($repair && 'prod' === $this->environment && true !== $input->getOption('force')) {
            $output->writeln('<error>--repair in prod needs --force.</error>');

            return Command::INVALID;
        }
        $findings = $this->lock->run(fn (): array => $this->records->check($repair, true === $input->getOption('verify-hashes')));
        $open = 0;

        foreach ($findings as $finding) {
            $output->writeln(sprintf('%s %s%s', $finding['code'], $finding['id'], $finding['repaired'] ? ' repaired' : ''), OutputInterface::OUTPUT_RAW);
            $open += $finding['repaired'] ? 0 : 1;
        }
        $output->writeln(sprintf('%d finding(s), %d open.', count($findings), $open));

        return 0 === $open ? Command::SUCCESS : Command::FAILURE;
    }
}
