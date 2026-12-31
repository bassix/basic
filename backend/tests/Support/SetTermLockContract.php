<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Blog\Application\WriteBlog;
use App\Core\Fixtures\DemoSet;
use App\Core\Shared\Application\Rejected;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Process\Process;

/** Probe real shared locks from another process while usage checks and deletion run on the selected engine. */
trait SetTermLockContract
{
    /** @return iterable<string, array{string, bool}> */
    public static function termAssignmentOrders(): iterable
    {
        foreach (['categories', 'tags'] as $collection) {
            yield $collection . ', editor first' => [$collection, true];

            yield $collection . ', prune first' => [$collection, false];
        }
    }

    #[DataProvider('termAssignmentOrders')]
    public function testTermPruneExcludesConcurrentAssignmentsAndRetainsCommittedForeignUse(string $collection, bool $editorFirst): void
    {
        $this->manifest();
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['terms'] = [$collection => ['obsolete' => array_fill(0, 7, 'Obsolete')]];
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('loaded', $this->load(false));
        $set = DemoSet::read($this->directory, 'mini');
        $id = $set->uuid('term', $collection . ':obsolete');
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $writer = $c->get(WriteBlog::class);
        $body = [
            'status'       => 'draft',
            'categoryIds'  => 'categories' === $collection ? [$id] : [],
            'tagIds'       => 'tags' === $collection ? [$id] : [],
            'translations' => [['locale' => 'en', 'title' => 'Foreign post', 'slug' => 'foreign-post', 'excerpt' => '', 'bodyMarkdown' => 'Operator text.']],
        ];
        $post = $editorFirst ? $writer->save(null, $body) : null;
        $manifest['terms'] = new \stdClass();
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $barriers = [];
        $probe = $c->get(SetLoadFailure::class);
        $probe->arm(function (string $sql, array $params) use ($id, &$barriers): bool {
            $usage = str_starts_with($sql, 'SELECT term_id FROM page_category');
            $deletion = str_starts_with($sql, 'DELETE FROM blog_term WHERE');

            if ((!$usage && !$deletion) || !\in_array($id, $params, true)) {
                return false;
            }
            $process = new Process([PHP_BINARY, __DIR__ . '/set-term-lock-probe.php'], \dirname(__DIR__, 2), timeout: 15);
            $process->mustRun();
            self::assertSame(['route' => false, 'media' => false], json_decode($process->getOutput(), true, 8, \JSON_THROW_ON_ERROR));
            $barriers[] = $usage ? 'usage' : 'deletion';

            return false;
        });

        try {
            self::assertSame('replaced', $this->load(true));
        } finally {
            $probe->disarm();
        }
        self::assertContains('usage', $barriers);
        $table = 'categories' === $collection ? 'blog_post_category' : 'blog_post_tag';

        if ($editorFirst) {
            self::assertNotFalse($db->fetchOne('SELECT id FROM blog_term WHERE id = ?', [$id]));
            self::assertSame($id, $db->fetchOne('SELECT term_id FROM ' . $table . ' WHERE post_id = ?', [$post]));
            self::assertNotContains('deletion', $barriers);
            self::assertSame('replaced', $this->load(true));
        } else {
            self::assertContains('deletion', $barriers);
            self::assertFalse($db->fetchOne('SELECT id FROM blog_term WHERE id = ?', [$id]));

            try {
                $writer->save(null, $body);
                self::fail('An assignment admitted after pruning must reject the vanished term.');
            } catch (Rejected $error) {
                self::assertSame('validation', $error->getMessage());
            }
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE term_id = ?', [$id]));
        }
    }
}
