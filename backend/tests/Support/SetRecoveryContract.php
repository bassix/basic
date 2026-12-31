<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Site\Domain\Operator;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Event\PreFlushEventArgs;
use Doctrine\ORM\Events;

/** The same set converges after an unexpected write failure, through either model's independent transactions. */
trait SetRecoveryContract
{
    public function testSecondRunAfterMidLoadFailureConverges(): void
    {
        $this->gallery();
        self::assertSame('loaded', $this->load(false));
        $this->gallery(true);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $listener = new class() {
            public function preFlush(PreFlushEventArgs $event): void
            {
                $operator = $event->getObjectManager()->find(Operator::class, 1);

                if ($operator instanceof Operator && 'Replacement Company' === $operator->legalName) {
                    throw new \LogicException('Injected mid-load persistence failure.');
                }
            }
        };
        $events = $entities->getEventManager();
        $events->addEventListener([Events::preFlush], $listener);

        try {
            $this->load(true);
            self::fail('The injected failure must stop the load.');
        } catch (\RuntimeException $error) {
            self::assertInstanceOf(\LogicException::class, $error->getPrevious());
            self::assertStringContainsString('operator', $error->getMessage());
            self::assertStringContainsString('completed parts:', $error->getMessage());
            self::assertStringContainsString('media', $error->getMessage());
            self::assertStringContainsString('content', $error->getMessage());
            self::assertStringContainsString('rerun the same set with --overwrite', $error->getMessage());
            self::assertStringNotContainsString('nothing was changed', $error->getMessage());
        } finally {
            $events->removeEventListener([Events::preFlush], $listener);
            $entities->clear();
        }
        $db = self::getContainer()->get(Connection::class);
        self::assertSame('Original Company', $db->fetchOne('SELECT legal_name FROM operators WHERE id = 1'));
        self::assertSame(2, (int) $db->fetchOne("SELECT COUNT(*) FROM media_asset WHERE asset_key IN ('demo-mini-picture', 'demo-mini-added')"));
        self::assertFalse($db->fetchOne("SELECT id FROM fixture_load WHERE id = 'project-mini-operator'"));

        try {
            $this->load(false);
            self::fail('An interrupted load cannot claim to be unchanged.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('--overwrite', $error->getMessage());
        }
        self::assertSame('replaced', $this->load(true));
        self::assertSame('Replacement Company', $this->stored()['legalName']);
        self::assertSame([], $this->image()->caption);
        $state = $this->recoveryState();
        self::assertContains('Changed', array_column($state['texts'], 'title'));
        self::assertSame('unchanged', $this->load(false));
        self::assertSame($state, $this->recoveryState());
        self::assertSame('replaced', $this->load(true));
        self::assertSame($state, $this->recoveryState(), 'A repeated replacement reaches the same records, media and translations.');
    }

    /** @return array{
     *     operator: array<string, mixed>,
     *     texts: list<array<string, mixed>>,
     *     media: list<array<string, mixed>>,
     *     blocks: list<array<string, mixed>>,
     *     entries: list<array<string, mixed>>,
     * } */
    private function recoveryState(): array
    {
        $db = self::getContainer()->get(Connection::class);
        $v4 = 'v4' === self::getContainer()->getParameter('app.content_model');
        $texts = $v4 ? 'page_translation' : 'blog_post_translation';

        return [
            'operator' => $this->stored(),
            'texts'    => $db->fetchAllAssociative('SELECT title,slug,excerpt FROM ' . $texts . ' ORDER BY title,slug'),
            'media'    => $db->fetchAllAssociative('SELECT id,asset_key,hash,alt,title,caption,folder_id FROM media_asset ORDER BY asset_key'),
            'blocks'   => $db->fetchAllAssociative('SELECT content_id,block_id,type,shared FROM content_block ORDER BY content_id,position'),
            'entries'  => $db->fetchAllAssociative('SELECT id,labels,target_type,target_value FROM navigation_entry ORDER BY id'),
        ];
    }
}
