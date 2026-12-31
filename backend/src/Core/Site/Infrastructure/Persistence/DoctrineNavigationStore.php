<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class DoctrineNavigationStore implements NavigationStore
{
    public function __construct(private EntityManagerInterface $em, #[Autowire('%app.content_model%')] private string $contentModel = 'v3')
    {
    }

    public function entries(string $root = NavigationEntry::TREE): array
    {
        $items = [];

        foreach ($this->em->getConnection()->createQueryBuilder()->select('e.id', 'e.labels', 'e.target_type', 'e.target_value', 'e.visible', 'e.new_tab', 'e.address', 'e.access', 'e.access_groups')->from('navigation_entry', 'e')->innerJoin('e', 'tree_node', 'n', 'n.id = e.id')->where('n.tree_key = :root')->setParameter('root', $root)->orderBy('e.id')->executeQuery()->fetchAllAssociative() as $row) {
            try {
                $raw = json_decode((string) $row['labels'], true, 3, \JSON_THROW_ON_ERROR);
                $labels = [];

                if (!\is_array($raw)) {
                    throw new \InvalidArgumentException();
                }

                foreach ($raw as $locale => $label) {
                    if (!\is_string($locale) || !\is_string($label)) {
                        throw new \InvalidArgumentException();
                    }
                    $labels[$locale] = $label;
                }
                $address = null === $row['address'] ? null : json_decode((string) $row['address'], true, 6, \JSON_THROW_ON_ERROR);

                if (null !== $address && !\is_array($address)) {
                    throw new \InvalidArgumentException();
                }
                $items[] = new NavigationEntry((string) $row['id'], $labels, (string) $row['target_type'], (string) $row['target_value'], $this->flag($row['visible']), $this->flag($row['new_tab']), $address, (string) $row['access'], array_values(array_map(strval(...), json_decode((string) $row['access_groups'], true, 3, \JSON_THROW_ON_ERROR))), inheritTitle: 'v4' === $this->contentModel);
            } catch (\JsonException|\InvalidArgumentException $error) {
                throw new Rejected(Rejection::StoreUnavailable, previous: $error);
            }
        }

        return $items;
    }

    public function revision(string $root = NavigationEntry::TREE): ?int
    {
        $value = $this->em->getConnection()->createQueryBuilder()->select('revision')->from('tree_key')->where('tree_key = :key')->setParameter('key', $root)->fetchOne();

        return false === $value ? null : (int) $value;
    }

    public function save(NavigationEntry $entry): void
    {
        $db = $this->em->getConnection();
        $data = ['labels' => json_encode($entry->labels, \JSON_THROW_ON_ERROR), 'target_type' => $entry->targetType, 'target_value' => $entry->targetValue, 'visible' => $entry->visible, 'new_tab' => $entry->newTab, 'address' => null === $entry->address ? null : json_encode($entry->address, \JSON_THROW_ON_ERROR), 'access' => $entry->access, 'access_groups' => $entry->accessGroups];
        $types = ['visible' => Types::BOOLEAN, 'new_tab' => Types::BOOLEAN, 'access_groups' => Types::JSON];
        $exists = false !== $db->createQueryBuilder()->select('id')->from('navigation_entry')->where('id = :id')->setParameter('id', $entry->id)->fetchOne();

        if ($exists) {
            $db->update('navigation_entry', $data, ['id' => $entry->id], $types);
        } else {
            $db->insert('navigation_entry', ['id' => $entry->id, ...$data], $types);
        }
    }

    public function delete(string $id): void
    {
        $this->em->getConnection()->delete('navigation_entry', ['id' => $id]);
    }

    private function flag(mixed $value): bool
    {
        return match ($value) {
            true, 1, '1', 't', 'true'   => true,
            false, 0, '0', 'f', 'false' => false,
            default                     => throw new \InvalidArgumentException(),
        };
    }
}
