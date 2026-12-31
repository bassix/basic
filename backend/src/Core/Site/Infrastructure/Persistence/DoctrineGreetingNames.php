<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Site\Application\GreetingNames;
use App\Core\Site\Domain\GreetingNameEntry;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineGreetingNames implements GreetingNames
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function all(): array
    {
        return array_map(static fn (GreetingNameEntry $entry): string => $entry->name->value, $this->em->getRepository(GreetingNameEntry::class)->findBy([], ['id' => 'ASC']));
    }
}
