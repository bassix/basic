<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\AccountKind;
use App\Core\Identity\Application\AccountPages;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Domain\ComposedText;
use Doctrine\ORM\EntityManagerInterface;

/** Shared SQL window: kind and language constrain both the rows and their view counts. */
final readonly class DoctrineAccountPages implements AccountPages
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function page(
        AdminListWindow $window,
        string $search,
        ?Profile $profile,
        ?UserStatus $status,
        bool $includeTrash,
        string $sort,
        string $direction,
        AccountKind $kind = AccountKind::Staff,
        string $locale = '',
    ): array {
        $base = $this->em->createQueryBuilder()->from(User::class, 'u');
        // CONCAT casts the JSON profiles to text on all supported engines. Counts use this same scope.
        $staffScope = "(CONCAT('', u.profiles) LIKE :admin"
            . " OR CONCAT('', u.profiles) LIKE :editorial OR CONCAT('', u.profiles) LIKE :contact)";

        if (AccountKind::Customer === $kind) {
            $base->andWhere("CONCAT('', u.profiles) LIKE :customer")
                ->setParameter('customer', '%"ROLE_CUSTOMER"%');
        } else {
            $base->andWhere($staffScope)
                ->setParameter('admin', '%"ROLE_ADMIN"%')
                ->setParameter('editorial', '%"ROLE_EDITORIAL"%')
                ->setParameter('contact', '%"ROLE_CONTACT"%');
        }

        if ('' !== $locale) {
            $base->andWhere('u.locale = :locale')->setParameter('locale', $locale);
        }
        $search = mb_strtolower(ComposedText::of(trim($search)));

        if ('' !== $search) {
            // The Contact inbox uses the same native LOWER/LIKE contract; SQLite folds ASCII only.
            $base->andWhere("(LOWER(u.displayName) LIKE :search ESCAPE '!' OR LOWER(u.email) LIKE :search ESCAPE '!')")
                ->setParameter('search', '%' . strtr($search, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%');
        }

        if ($profile instanceof Profile) {
            // CONCAT casts JSON to text on all supported engines; quoted enum names match complete JSON values.
            $base->andWhere("CONCAT('', u.profiles) LIKE :profile")->setParameter('profile', '%"' . $profile->value . '"%');
        }
        $counts = ['all' => 0, 'active' => 0, 'pending' => 0, 'deactivated' => 0, 'trash' => 0];
        $grouped = (clone $base)->select('u.status AS status', 'COUNT(u.id) AS total')->groupBy('u.status')->getQuery()->getArrayResult();

        foreach ($grouped as $row) {
            $state = $row['status'] instanceof UserStatus ? $row['status']->value : (string) $row['status'];
            $counts[$state] = (int) $row['total'];

            if ('trash' !== $state) {
                $counts['all'] += (int) $row['total'];
            }
        }
        $page = (clone $base)->select('u');

        if ($status instanceof UserStatus) {
            $page->andWhere('u.status = :status')->setParameter('status', $status->value);
        } elseif (!$includeTrash) {
            $page->andWhere('u.status != :trash')->setParameter('trash', UserStatus::Trash->value);
        }
        $column = match ($sort) {
            'name'      => 'LOWER(COALESCE(u.displayName, u.email))',
            'email'     => 'u.email',
            'state'     => 'u.status',
            'lastLogin' => 'u.lastLoginAt',
            default     => 'u.createdAt',
        };

        // Explicit null rank keeps never-signed-in rows first ascending on all three engines.
        if ('lastLogin' === $sort) {
            $page->addSelect('CASE WHEN u.lastLoginAt IS NULL THEN 0 ELSE 1 END AS HIDDEN loginRank')->orderBy('loginRank', $direction);
            $page->addOrderBy($column, $direction);
        } else {
            $page->orderBy($column, $direction);
        }

        if ('state' === $sort) {
            $page->addOrderBy('LOWER(COALESCE(u.displayName, u.email))', 'ASC');
        }
        $page->addOrderBy('u.id', 'ASC')->setFirstResult(($window->page - 1) * $window->size)->setMaxResults($window->size);
        $total = $status instanceof UserStatus ? $counts[$status->value] : $counts['all'] + ($includeTrash ? $counts['trash'] : 0);

        return ['items' => array_values($page->getQuery()->getResult()), 'total' => $total, 'counts' => $counts];
    }
}
