<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Console;

use App\Core\Blog\Application\ContentModel;
use App\Core\Blog\Application\Upgrade\BackupEvidence;
use App\Core\Blog\Application\Upgrade\BackupRefused;
use App\Core\Blog\Application\Upgrade\ContentUpgrade;
use App\Core\Blog\Application\Upgrade\UpgradeRow;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Moves an installation from Markdown bodies to blocks and language states (#936 package 6, R-32-70 to R-32-85).
 * `--dry-run` reports and writes nothing; a plain run converts and stages the result while the site keeps rendering
 * Markdown; `--commit` converts what is missing, then switches the site to blocks; `--rollback` removes what the
 * command staged, before the commit only. A write needs a fresh verified backup (`bin/content-upgrade.sh` takes it) or `--skip-backup`.
 */
#[AsCommand(name: 'app:content:upgrade', description: 'Convert page bodies to blocks and add language states: --dry-run reports, a plain run stages, --commit switches the site, --rollback undoes the staging before the commit.')]
final readonly class UpgradeContentCommand
{
    public function __construct(private ContentUpgrade $upgrade, private ContentModel $model, private BackupEvidence $backup)
    {
    }

    public function __invoke(
        OutputInterface $output,
        #[Option('Report what would be converted and write nothing')]
        bool $dryRun = false,
        #[Option('Convert what is missing, then switch the site to blocks (the point of no return)')]
        bool $commit = false,
        #[Option('Remove what this command staged; only before --commit')]
        bool $rollback = false,
        #[Option('Do not require a verified backup (a test database or a restore point you hold)')]
        bool $skipBackup = false,
        #[Option('Machine-readable output')]
        bool $json = false,
    ): int {
        if (\count(array_filter([$dryRun, $commit, $rollback])) > 1) {
            $output->writeln('Use only one of --dry-run, --commit and --rollback.');

            return Command::INVALID;
        }

        if ($rollback) {
            return $this->rollback($output, $json);
        }

        if ($this->model->isBlocks()) {
            return $this->done($output, $json, 'committed', [], 'The site renders from blocks already; nothing to do. A rollback now is the restore of the pre-upgrade backup (docs/operations.md).');
        }
        $archive = null;

        if (!$dryRun && !$skipBackup) {
            try {
                $archive = $this->backup->verified();
            } catch (BackupRefused $refused) {
                $output->writeln('Refused: ' . $refused->getMessage());
                $output->writeln('bin/content-upgrade.sh takes the backup and then runs this command.');

                return Command::FAILURE;
            }
        }
        $rows = $this->upgrade->run(!$dryRun);
        $aborted = array_filter($rows, static fn (UpgradeRow $row): bool => UpgradeRow::ABORTED === $row->action);

        if ($commit && [] !== $aborted) {
            // A committed site never converts again: an aborted content would stay on Markdown for good, so the flip waits until each one is fixed and staged.
            $code = $this->done($output, $json, 'commit-refused', $rows, 'Not committed: fix the contents marked "aborted" above, run the command again, then --commit. The site still renders Markdown.', $archive);

            return Command::SUCCESS === $code ? Command::FAILURE : $code;
        }

        if ($commit) {
            $this->upgrade->commit();
        }
        $code = $this->done($output, $json, $dryRun ? 'dry-run' : ($commit ? 'committed' : 'staged'), $rows, null, $archive);

        return [] !== $aborted && !$dryRun ? Command::FAILURE : $code;
    }

    private function languages(UpgradeRow $row): string
    {
        return [] === $row->languages ? '-' : implode(' ', array_map(static fn (string $locale, string $state): string => $locale . '=' . $state, array_keys($row->languages), $row->languages));
    }

    private function rollback(OutputInterface $output, bool $json): int
    {
        try {
            $result = $this->upgrade->rollback();
        } catch (\LogicException) {
            $output->writeln('Refused: the upgrade is committed. Roll back by restoring the pre-upgrade backup (bin/restore.sh <archive> --target <project>, docs/operations.md). Edits made after the commit are lost by a restore.');

            return Command::FAILURE;
        }

        $kept = [] === $result['kept'] ? '' : \sprintf(' Kept the blocks or states an editor changed after staging for: %s.', implode(', ', $result['kept']));

        $rendering = [] === $result['kept'] ? 'the site keeps rendering Markdown' : 'the site keeps rendering Markdown, except the kept contents, which render from their blocks, states and snapshots';

        return $this->done($output, $json, 'rolled-back', [], \sprintf('Rolled back %d content(s); %s.', $result['rolledBack'], $rendering) . $kept);
    }

    /** @param list<UpgradeRow> $rows */
    private function done(OutputInterface $output, bool $json, string $mode, array $rows, ?string $message = null, ?string $archive = null): int
    {
        $aborted = array_values(array_filter($rows, static fn (UpgradeRow $row): bool => UpgradeRow::ABORTED === $row->action));

        if ($json) {
            $output->writeln(json_encode(['mode' => $mode, 'backup' => $archive, 'message' => $message, 'contents' => array_map(static fn (UpgradeRow $row): array => $row->toArray(), $rows), 'aborted' => \count($aborted)], \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE|\JSON_UNESCAPED_SLASHES));

            return Command::SUCCESS;
        }
        $verb = ['dry-run' => 'would be converted', 'staged' => 'staged', 'committed' => 'converted'][$mode] ?? '';

        foreach ($rows as $row) {
            $output->writeln(\sprintf('%-9s %-4s %s  %s  blocks=%d  %s%s', $row->action, $row->kind, $row->id, $row->title, $row->blocks, $this->languages($row), null === $row->reason ? '' : '  (' . $row->reason . ')'));
        }

        if ([] !== $rows) {
            $changed = \count(array_filter($rows, static fn (UpgradeRow $row): bool => \in_array($row->action, [UpgradeRow::CONVERT, UpgradeRow::REFRESH], true)));
            $output->writeln(\sprintf('%d content(s) %s, %d unchanged, %d not converted.', $changed, $verb, \count($rows) - $changed - \count($aborted), \count($aborted)));
        }

        if ([] !== $aborted) {
            $output->writeln('WARNING: the contents marked "aborted" were not converted and keep rendering from Markdown; fix their text and run again.');
        }

        if (null !== $archive) {
            $output->writeln('Backup: ' . $archive . ' (restore: bin/restore.sh <archive> --target <fresh project>, see docs/operations.md; edits made after the commit are lost by a restore).');
        }

        if ('staged' === $mode) {
            $output->writeln('The site still renders Markdown. Check it, then run with --commit to switch to blocks, or with --rollback to undo. Keep this window short: while contents are staged the admin already shows their language states, the public site does not.');
        }

        if ('committed' === $mode && null === $message) {
            $output->writeln('Committed: the site renders blocks next to bodyHtml for this release. Rollback is now the restore of the pre-upgrade backup.');
        }

        if (null !== $message) {
            $output->writeln($message);
        }

        return Command::SUCCESS;
    }
}
