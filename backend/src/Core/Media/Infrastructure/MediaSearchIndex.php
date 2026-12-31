<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaSearchText;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\Bundle\DoctrineBundle\Attribute\AsDoctrineListener;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Event\OnFlushEventArgs;
use Doctrine\ORM\Event\PostPersistEventArgs;
use Doctrine\ORM\Event\PreUpdateEventArgs;
use Doctrine\ORM\Events;

/** Covers uploads, patches, imports, fixtures and direct entity writes, including translated-title removal. */
#[AsDoctrineListener(event: Events::onFlush)]
#[AsDoctrineListener(event: Events::preUpdate)]
#[AsDoctrineListener(event: Events::postPersist)]
final readonly class MediaSearchIndex
{
    public function __construct(private SiteBrandReader $site)
    {
    }

    public function onFlush(OnFlushEventArgs $event): void
    {
        $em = $event->getObjectManager();
        $uow = $em->getUnitOfWork();
        $changed = [...$uow->getScheduledEntityInsertions(), ...$uow->getScheduledEntityUpdates()];

        foreach ($changed as $entity) {
            if (isset($uow->getEntityChangeSet($entity)['defaultLocale'])) {
                // Synchronize only assets already managed; never hydrate the library into the UnitOfWork.
                $changed = [...$changed, ...array_values($uow->getIdentityMap()[MediaAsset::class] ?? [])];

                break;
            }
        }
        $assets = array_filter($changed, static fn (object $entity): bool => $entity instanceof MediaAsset && !$uow->isScheduledForDelete($entity));

        if ([] === $assets) {
            return;
        }
        $locale = ($this->site)()->defaultLocale ?? '';

        foreach ($assets as $entity) {
            $entity->title = array_map(ComposedText::of(...), $entity->title);
            // MariaDB TEXT is bounded in bytes; keep complete UTF-8 characters below its limit.
            $entity->searchText = mb_strcut(MediaSearchText::normalize(implode(' ', [...$entity->title, $entity->filename ?? ''])), 0, 64000, 'UTF-8');
            $entity->nameSort = $this->name($entity->title, $entity->filename, $locale);
            $uow->recomputeSingleEntityChangeSet($em->getClassMetadata(MediaAsset::class), $entity);
        }
    }

    public function preUpdate(PreUpdateEventArgs $event): void
    {
        if ($event->hasChangedField('defaultLocale')) {
            $this->reindex($event->getObjectManager());
        }
    }

    public function postPersist(PostPersistEventArgs $event): void
    {
        if (isset($event->getObjectManager()->getUnitOfWork()->getEntityChangeSet($event->getObject())['defaultLocale'])) {
            $this->reindex($event->getObjectManager());
        }
    }

    private function reindex(EntityManagerInterface $em): void
    {
        // Lifecycle writes run inside Doctrine's flush transaction. DQL in onFlush would precede that transaction.
        $locale = ($this->site)()->defaultLocale ?? '';
        $after = '';

        do {
            /** @var list<array{id: string, title: array<string, string>, filename: ?string}> $rows */
            $rows = $em->createQueryBuilder()->select('a.id, a.title, a.filename')->from(MediaAsset::class, 'a')
                ->where('a.id > :after')->setParameter('after', $after)->orderBy('a.id', 'ASC')->setMaxResults(100)->getQuery()->getArrayResult();

            if ([] === $rows) {
                break;
            }
            $cases = [];
            $parameters = [];

            foreach ($rows as $index => $row) {
                $cases[] = 'WHEN a.id = :id' . $index . ' THEN :name' . $index;
                $parameters['id' . $index] = $row['id'];
                $parameters['name' . $index] = $this->name($row['title'], $row['filename'], $locale);
                $after = $row['id'];
            }
            $update = $em->createQuery('UPDATE ' . MediaAsset::class . ' a SET a.nameSort = CASE ' . implode(' ', $cases) . ' ELSE a.nameSort END WHERE a.id IN (:ids)');

            foreach ($parameters as $key => $value) {
                $update->setParameter($key, $value);
            }
            $update->setParameter('ids', array_column($rows, 'id'))->execute();
        } while (100 === count($rows));
    }

    /** @param array<string, string> $titles */
    private function name(array $titles, ?string $filename, string $locale): string
    {
        $title = trim($titles[$locale] ?? '');

        return mb_substr(MediaSearchText::normalize('' !== $title ? $title : ($filename ?? '')), 0, 500);
    }
}
