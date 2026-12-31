<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Media\Domain\MediaFolder;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Domain\TreeNode;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Target identity is independent of the Symfony runtime; force only confirms an admitted import. */
final class QaVolumeAdmission
{
    private bool $writing = false;

    public function __construct(
        private readonly FixtureSafety $safety,
        private readonly EntityManagerInterface $entities,
        private readonly DemoBackup $backups,
        private readonly string $declaredTarget,
        #[Autowire('%kernel.project_dir%')]
        private readonly string $project,
        private readonly ?ContentSetSections $sections = null,
    ) {
    }

    /** @return array<string, string> */
    public function requiredSeeds(): array
    {
        return ($this->sections ?? ContentSetSections::standalone($this->entities))->requiredSeeds();
    }

    public function admit(string $target): void
    {
        if (!\in_array($this->declaredTarget, ['local', 'dev'], true)) {
            throw new \DomainException('QA volume refused: instance must declare QA_FIXTURES_TARGET=local or dev.');
        }

        if (!\in_array($target, ['local', 'dev'], true)) {
            throw new \DomainException('QA volume refused: select --target=local or dev.');
        }

        if ($target !== $this->declaredTarget) {
            throw new \DomainException('QA volume refused: selected target does not match the instance declaration.');
        }
    }

    /** @return array{environment: string, database: string, engine: string, counts: array<string, int>, backupRequired: bool} */
    public function preview(string $target): array
    {
        $this->admit($target);
        $state = $this->safety->inspect();

        // FixtureSafety already counts the mail records. Include empty containers as well.
        foreach ([MediaFolder::class, NavigationEntry::class, TreeNode::class, TreeRoot::class] as $class) {
            $state['counts'][$this->entities->getClassMetadata($class)->getTableName()] = $this->entities->getRepository($class)->count([]);
        }
        $count = static function (string $table, int $rows) use (&$state): void {
            $state['counts'][$table] = $rows;
        };
        $plan = new QaVolumePlan(new \DateTimeImmutable('@0'));
        $sections = $this->sections ?? ContentSetSections::standalone($this->entities);
        $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::ADMISSION, $plan->anchor, $plan->uuid(...), count: $count);

        foreach ($sections->checkpoints($plan, $ctx) as $parts) {
            $sections->run('validate', $parts, $ctx);
        }
        // Migration-installed descriptors are empty only while all their metadata remains pristine.
        $state['counts']['tree_root'] -= $this->pristineBootstrapRoots();
        $state['backupRequired'] = 0 < array_sum($state['counts']);

        return $state;
    }

    /**
     * Only the complete-profile coordinator supplies the writer; admission is active only inside that closure.
     * DemoBackup returns only after the paired database/media archive has passed the existing backup verifier.
     *
     * @param callable(): void $writer
     */
    public function write(string $target, bool $confirmed, callable $writer): void
    {
        $this->admit($target);

        if (!$confirmed) {
            throw new \DomainException('QA volume refused: import not confirmed; non-interactive use requires --force.');
        }
        $state = $this->preview($target);

        if ($state['backupRequired']) {
            try {
                $path = $this->backups->create($state['engine'], $state['database']);

                if (!$this->privateArchive($path)) {
                    throw new \RuntimeException('Invalid backup result.');
                }
            } catch (\Throwable) {
                throw new \DomainException('QA volume refused: verified private database/media backup required; backup failed.');
            }
        }
        $this->writing = true;

        try {
            $writer();
        } finally {
            $this->writing = false;
        }
    }

    public function requireWriting(): void
    {
        if (!$this->writing) {
            throw new \LogicException('QA writes require completed preflight and backup admission.');
        }
    }

    private function pristineBootstrapRoots(): int
    {
        $defaults = [
            new TreeRoot('blog:categories', 'blog.taxonomy', 'taxonomy', ['en' => 'Blog categories', 'de' => 'Blogkategorien', 'pl' => 'Kategorie bloga', 'fr' => 'Catégories du blog', 'es' => 'Categorías del blog', 'nl' => 'Blogcategorieën', 'it' => 'Categorie del blog']),
            new TreeRoot('nav:main', 'site.navigation', 'navigation', ['en' => 'Main Header', 'de' => 'Hauptnavigation', 'pl' => 'Menu główne', 'fr' => 'Navigation principale', 'es' => 'Navegación principal', 'nl' => 'Hoofdnavigatie', 'it' => 'Navigazione principale']),
            new TreeRoot('nav:footer', 'site.navigation', 'navigation', ['en' => 'Footer', 'de' => 'Fußzeile', 'pl' => 'Stopka', 'fr' => 'Pied de page', 'es' => 'Pie de página', 'nl' => 'Voettekst', 'it' => 'Piè di pagina'], 1),
        ];
        $count = 0;

        foreach ($defaults as $default) {
            $defaultLabels = $default->labels;
            ksort($defaultLabels);

            // Array hydration reads current metadata even after a catalog writes directly through DBAL.
            /** @var list<array{consumer: string, purpose: string, labels: array<string, string>, sortOrder: int}> $rows */
            $rows = $this->entities->createQuery('SELECT r.consumer, r.purpose, r.labels, r.sortOrder FROM ' . TreeRoot::class . ' r WHERE r.id = :id')->setParameter('id', $default->id)->getArrayResult();

            foreach ($rows as $row) {
                ksort($row['labels']);

                if ($row['consumer'] === $default->consumer && $row['purpose'] === $default->purpose && $row['labels'] === $defaultLabels && $row['sortOrder'] === $default->sortOrder) {
                    ++$count;
                }
            }
        }

        return $count;
    }

    private function privateArchive(string $path): bool
    {
        $directory = $this->project . '/var/data/backups';
        clearstatcache();

        return realpath($directory) === $directory && realpath($path) === $path && \dirname($path) === $directory
            && is_file($path) && is_readable($path) && filesize($path) > 0
            && 0 === (fileperms($path) & 0o077) && 0 === (fileperms($directory) & 0o077)
            && fileowner($path) === fileowner($directory);
    }
}
