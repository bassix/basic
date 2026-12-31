<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Domain\Post;
use App\Core\Site\Application\PageContent;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class PublicationDatesTest extends KernelTestCase
{
    public function testSortMetadataCrossesTheQueryBatchWithoutHydratingContent(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $instant = new \DateTimeImmutable('2021-01-01T00:00:00Z');
        $ids = [];

        for ($i = 1; $i <= 502; ++$i) {
            $id = sprintf('019abbbb-0000-7000-8000-%012d', $i);
            $em->persist(new Post($id, [], publishedAt: 1 === $i ? null : $instant, kind: 501 === $i ? 'page' : 'post'));

            if ($i <= 501) {
                $ids[] = $id;
            }
        }
        $em->flush();
        $em->clear();
        $reader = self::getContainer()->get(PageContent::class);
        self::assertSame([], $reader->publicationDates([]));
        $dates = $reader->publicationDates([...$ids, $ids[0], '019abbbb-0000-7000-8000-000000000999']);
        self::assertCount(501, $dates);
        self::assertArrayHasKey($ids[0], $dates);
        self::assertNull($dates[$ids[0]]);
        self::assertEquals($instant, $dates[$ids[499]]);
        self::assertNull($dates[$ids[500]], 'Page cards expose no publication date even when their editorial row has one.');
        self::assertSame([], array_diff($ids, array_keys($dates)));
        self::assertSame([], $em->getUnitOfWork()->getIdentityMap(), 'Sort metadata must not hydrate posts, translations, snapshots or blocks.');
    }
}
