<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Domain\TreeNode;
use App\Core\Site\Application\PublicCategoryNavigationUsage;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrinePublicCategoryNavigationUsage implements PublicCategoryNavigationUsage
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function count(array $categoryIds): int
    {
        if ([] === $categoryIds) {
            return 0;
        }

        return (int) $this->em->createQueryBuilder()->select('COUNT(e.id)')->from(NavigationEntry::class, 'e')->innerJoin(TreeNode::class, 'n', 'WITH', 'n.id = e.id AND n.tree = :tree')->where('e.targetType = :type AND e.targetValue IN (:ids)')->setParameter('tree', NavigationEntry::TREE)->setParameter('type', 'category')->setParameter('ids', $categoryIds)->getQuery()->getSingleScalarResult();
    }
}
