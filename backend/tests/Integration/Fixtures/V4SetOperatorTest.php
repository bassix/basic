<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\PageReader;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Shared\Application\Rejected;
use App\Tests\Support\SetLoadKernel;
use App\Tests\Support\SetMediaPreflightContract;
use App\Tests\Support\SetOperatorContract;
use App\Tests\Support\SetRecoveryContract;
use App\Tests\Support\SetStagingContract;
use App\Tests\Support\V4SetRetentionContract;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/** Whole-store snapshots must not race with another worker's media import or cleanup. */
#[Group('critical')]
#[Group('serial')]
#[Group('content-v4')]
final class V4SetOperatorTest extends KernelTestCase
{
    use SetOperatorContract;
    use SetMediaPreflightContract;
    use SetRecoveryContract;
    use SetStagingContract;
    use V4SetRetentionContract;

    public function testSetPageReferencesSurviveReplacement(): void
    {
        $this->gallery();
        self::assertSame('loaded', $this->load(false));
        file_put_contents(
            $this->directory . '/mini/content/about.blocks.json',
            '[{"type":"x-pagelink","shared":{"target":"{{page:about}}"},"translations":{"en":{"heading":"Here"}}}]',
        );
        self::assertSame('replaced', $this->load(true));
    }

    public function testReplacementCanWithdrawAndRepublishTheSamePageIdentity(): void
    {
        $this->manifest();
        self::assertSame('loaded', $this->load(false));
        $reader = self::getContainer()->get(PageReader::class);
        $page = $reader->byPath('en', 'about');
        self::assertNotNull($page);
        $pageId = $page->id;
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['contents'][0]['status'] = 'draft';
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('replaced', $this->load(true));
        self::assertNull($reader->byPath('en', 'about'));
        $manifest['contents'][0]['status'] = 'published';
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('replaced', $this->load(true));
        self::assertSame($pageId, $this->publicPageId('about'));
    }

    public function testMissingSetPageTargetRefusesBeforeAnyWrite(): void
    {
        $this->gallery();
        self::assertSame('loaded', $this->load(false));
        $path = $this->directory . '/mini/set.json';
        $data = json_decode((string) file_get_contents($path), true, 32, \JSON_THROW_ON_ERROR);
        $data['contents'][] = ['id' => 'unavailable', 'kind' => 'page', 'status' => 'draft', 'daysAgo' => 1];
        $data['header'][0]['children'] = [['id' => 'unavailable', 'type' => 'page', 'content' => 'unavailable']];
        file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
        copy($this->directory . '/mini/content/about.en.md', $this->directory . '/mini/content/unavailable.de.md');
        file_put_contents(
            $this->directory . '/mini/content/about.blocks.json',
            '[{"type":"x-pagelink","shared":{"target":"{{page:unavailable}}"},"translations":{"en":{"heading":"Here"}}}]',
        );
        $this->assertUnchangedRefusal('unknown demo page');
    }

    public function testEditorPageTargetsAndImportedMediaStillRequireExistingRecords(): void
    {
        $store = self::getContainer()->get(ContentStore::class);

        foreach (['target' => 'invalid_page', 'photo' => 'invalid_media'] as $field => $code) {
            $id = Uuid::v7()->toRfc4122();
            $block = new Block(Uuid::v7()->toRfc4122(), 'x-pagelink', 1, [$field => Uuid::v7()->toRfc4122()], ['en' => ['heading' => 'Here']]);
            $content = new Content($id, 'Invalid reference', [$block]);

            try {
                if ('photo' === $field) {
                    $store->saveForSet($content);
                } else {
                    $store->save($content, 0);
                }
                self::fail('Only preflighted page existence may be deferred by the set import entry point.');
            } catch (Rejected $error) {
                self::assertContains($code, array_column($error->violations, 'code'));
            }
            self::assertFalse(self::getContainer()->get(\Doctrine\DBAL\Connection::class)->fetchOne('SELECT id FROM content WHERE id = ?', [$id]));
        }
    }

    public function testSetWritesKeepAnExplicitVersionGuard(): void
    {
        $store = self::getContainer()->get(ContentStore::class);
        $id = Uuid::v7()->toRfc4122();
        $blocks = [new Block(Uuid::v7()->toRfc4122(), 'text', 1, [], ['en' => ['body' => 'Versioned content.']])];
        $store->saveForSet(new Content($id, 'Original', $blocks));
        $store->saveForSet(new Content($id, 'Current', $blocks), 1);

        try {
            $store->saveForSet(new Content($id, 'Stale', $blocks), 1);
            self::fail('A stale explicit version cannot overwrite a newer set content.');
        } catch (Rejected $error) {
            self::assertSame('version_conflict', $error->getMessage());
        }
        $db = self::getContainer()->get(\Doctrine\DBAL\Connection::class);
        self::assertSame('Current', $db->fetchOne('SELECT name FROM content WHERE id = ?', [$id]));
        self::assertSame(2, (int) $db->fetchOne('SELECT version FROM content WHERE id = ?', [$id]));
    }

    public function testPublicationCompletenessAndTaxonomyRefuseBeforeAnyWrite(): void
    {
        $this->gallery();
        self::assertSame('loaded', $this->load(false));
        $blocks = $this->directory . '/mini/content/about.blocks.json';
        file_put_contents($blocks, '[{"type":"text","shared":{},"translations":{"en":{"body":""}}}]');
        $this->assertUnchangedRefusal('no complete content');
        unlink($blocks);
        $path = $this->directory . '/mini/set.json';
        $data = json_decode((string) file_get_contents($path), true, 32, \JSON_THROW_ON_ERROR);
        $data['terms'] = ['categories' => ['topic' => ['Topic', 'Thema', 'Temat', 'Sujet', 'Tema', 'Onderwerp', 'Tema']]];
        $data['contents'][0]['categories'] = ['topic'];
        file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
        $this->assertUnchangedRefusal('taxonomy to a non-post page');
        $data['contents'][0]['categories'] = [];
        $data['contents'][0]['kind'] = 'post';
        file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
        $this->assertUnchangedRefusal('immutable type');
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new SetLoadKernel('test', true, 'v4');
    }
}
