<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Domain\FixtureLoad;
use Doctrine\ORM\EntityManagerInterface;

/** A one-time default: operator lists and deliberate deletions always win. */
final readonly class DefaultNewsletterListSeeder implements Seeder
{
    /** Stable provenance lets a set replace this default without mistaking an operator list for it. */
    public const string LIST_ID = '2f1ad2a5-eaa6-5385-b3c2-22219e0876c9';

    public const array NAMES = [
        'en' => 'Newsletter',
        'de' => 'Newsletter',
        'pl' => 'Newsletter',
        'fr' => 'Lettre d’information',
        'es' => 'Boletín informativo',
        'nl' => 'Nieuwsbrief',
        'it' => 'Newsletter',
    ];

    public const string RECEIPT = 'newsletter-default-initialized';

    public function __construct(private NewsletterLists $lists, private EntityManagerInterface $em, private Clock $clock)
    {
    }

    public function seed(): void
    {
        // Seed even while the module is off so later activation has a default list.
        $this->em->wrapInTransaction(function (): void {
            if (null !== $this->em->find(FixtureLoad::class, self::RECEIPT)) {
                return;
            }

            if ([] === $this->lists->all()) {
                $this->lists->save(new NewsletterList(self::LIST_ID, 'newsletter', self::NAMES, true, $this->clock->now()));
            }
            $this->em->persist(new FixtureLoad(self::RECEIPT));
        });
    }
}
