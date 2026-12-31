<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\FixtureLoad;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:fixtures:qa-volume', description: 'Load the complete synthetic QA profile on an explicitly selected acceptance target.')]
final readonly class QaVolumeCommand
{
    public function __construct(private QaVolumeAdmission $admission, private Clock $clock, private QaVolumeLoader $loader, private QaVolumeActivity $activity, private QaVolumeCampaigns $campaigns, private QaVolumeMedia $media, private QaVolumePages $pages, private EntityManagerInterface $entities, private FixtureStatistics $statistics)
    {
    }

    public function __invoke(
        OutputInterface $output,
        #[Option('Preview the full inventory without changing database, files or jobs.')]
        bool $dryRun = false,
        #[Option('Explicit acceptance target: local or dev; must match the instance declaration.')]
        string $target = '',
        #[Option('Explicitly confirm the import without an interactive prompt.')]
        bool $force = false,
    ): int {
        try {
            if (!$dryRun) {
                $changed = $this->loader->load($target, $force, [
                    'contacts-newsletter' => ['check' => $this->activity->preflight(...), 'write' => $this->activity->load(...)],
                    'campaign-history'    => ['check' => $this->campaigns->preflight(...), 'write' => $this->campaigns->load(...)],
                    'media-pages'         => [
                        'check' => function (QaVolumePlan $plan, QaVolumeReadProgress $progress): void {
                            $this->media->preflight($plan, $progress);
                            $this->pages->preflight($plan, $progress);
                        },
                        'write' => function (QaVolumePlan $plan, QaVolumeProgress $progress): void {
                            $this->media->load($plan, $progress);
                            $this->pages->load($plan, $progress);
                        },
                    ],
                ]);
                $this->statistics->analyze();
                $output->writeln($changed ? 'QA volume complete: protected media, draft Pages and inert history loaded.' : 'QA volume already complete: operator changes preserved; nothing refilled.');

                return Command::SUCCESS;
            }
            $state = $this->admission->preview($target);
            $plan = new QaVolumePlan($this->clock->now()->setTimezone(new \DateTimeZone('UTC')));
            $output->writeln('QA volume dry-run: planned additions (no changes made).');

            foreach ($plan->inventories() as $kind => $rows) {
                $output->writeln($kind . ': ' . \count($rows));

                foreach (['status', 'outcome', 'occasion'] as $field) {
                    $values = array_column(array_column($rows, 'data'), $field);

                    foreach (array_count_values($values) as $value => $count) {
                        $output->writeln('  ' . $field . ' ' . $value . ': ' . $count);
                    }
                }

                if ('asset' === $kind) {
                    $folders = array_count_values(array_column(array_column($rows, 'links'), 'folder'));

                    foreach (['broad', 'nested', 'empty'] as $folder) {
                        $output->writeln('  folder ' . $folder . ': ' . ($folders[$plan->uuid('folder', $folder)] ?? 0));
                    }
                }
            }

            foreach (ContentSetSections::declarations() as $class) {
                $output->writeln($class::summary());
            }
            $output->writeln($state['backupRequired'] ? 'Before import: verified private paired database/media backup required.' : 'Before import: no backup required for an empty database.');

            return Command::SUCCESS;
        } catch (\DomainException $error) {
            $output->writeln($error->getMessage());

            if (!$dryRun && [] !== $this->entities->createQuery('SELECT f.id FROM ' . FixtureLoad::class . ' f WHERE f.id LIKE :prefix')->setParameter('prefix', QaVolumePlan::OWNER . ':a:%')->getSingleColumnResult()) {
                $output->writeln('Partial owned work may remain. Rerun the same target to resume.');
            }
        } catch (\Throwable) {
            $output->writeln('QA volume import or inspection failed; partial owned work may remain. Rerun the same target to resume.');
        }

        return Command::FAILURE;
    }
}
