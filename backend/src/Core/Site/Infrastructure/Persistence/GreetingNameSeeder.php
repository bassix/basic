<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\Seeder;
use App\Core\Site\Domain\GreetingName;
use App\Core\Site\Domain\GreetingNameEntry;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

final readonly class GreetingNameSeeder implements Seeder
{
    private const array NAMES = [
        'Amira', 'André', 'Anika', 'Aoife', 'Asha', 'Ayşe', 'Bjørn', 'Chloé',
        'Diego', 'Elena', 'Fatima', 'Hana', 'Hiro', 'Ibrahim', 'Inès', 'Jamal',
        'Jiwoo', 'José', 'Kofi', 'Léa', 'Liam', 'Lin', 'Lucía', 'Maja',
        'Mateusz', 'Nadia', 'Nikhil', 'Noor', 'Omar', 'Priya', 'Sofia', 'Yuki',
    ];

    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function seed(): void
    {
        if (null !== $this->em->getRepository(GreetingNameEntry::class)->findOneBy([])) {
            return;
        }

        foreach (self::NAMES as $name) {
            $this->em->persist(new GreetingNameEntry(Uuid::v7()->toRfc4122(), new GreetingName($name)));
        }
        $this->em->flush();
    }
}
