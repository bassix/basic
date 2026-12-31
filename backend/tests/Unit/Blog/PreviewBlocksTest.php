<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Application\PreviewBlocks;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\Blocks\ImageBlock;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;

/** R-32-64: the preview spends the budget of the account before it validates or looks anything up. */
#[Group('critical')]
final class PreviewBlocksTest extends TestCase
{
    private const string IMAGE = '0195f3a0-0000-7000-8000-000000000001';

    public function testAnExhaustedBudgetAnswers429BeforeAnyValidationOrMediaLookup(): void
    {
        $lookups = 0;
        $store = $this->createMock(BlockStore::class);
        $media = self::createStub(MediaReferences::class);
        $media->method('publicImage')->willReturnCallback(static function () use (&$lookups): array {
            ++$lookups;

            return ['variants' => [], 'alt' => ''];
        });
        $media->method('publicImages')->willReturnCallback(static function (array $ids) use (&$lookups): array {
            ++$lookups;

            return array_fill_keys($ids, ['variants' => [], 'alt' => '']);
        });
        $catalog = new BlockCatalog([new ImageBlock()]);
        $preview = new PreviewBlocks(new BlockValidator($catalog, $store, $media), new PublicBlocks($catalog, $store, self::createStub(BlogBody::class), $media, new \App\Tests\Support\FixedClock()), $this->budget(2));
        $input = ['locale' => 'en', 'blocks' => [['type' => 'image', 'shared' => ['media' => self::IMAGE, 'variant' => 'full']]]];

        self::assertCount(1, $preview($input, 'editor@example.org'));
        self::assertCount(1, $preview($input, 'editor@example.org'));
        $lookupsBefore = $lookups;
        // from here a refused call may not read the store, validate or look up media: the mock store fails on any call
        $store->expects(self::never())->method(self::anything());

        foreach ([$input, ['locale' => 'xx'], ['locale' => 'en', 'blocks' => 'not a list']] as $refused) {
            try {
                $preview($refused, 'editor@example.org');
                self::fail('The exhausted budget must refuse the call.');
            } catch (Rejected $rejected) {
                self::assertSame(Rejection::RateLimited, $rejected->reason);
                self::assertGreaterThan(0, $rejected->retryAfter);
            }
        }
        self::assertSame($lookupsBefore, $lookups, 'No media lookup after the limit.');
    }

    public function testTheBudgetIsPerAccount(): void
    {
        $store = self::createStub(BlockStore::class);
        $media = self::createStub(MediaReferences::class);
        $catalog = new BlockCatalog([new ImageBlock()]);
        $preview = new PreviewBlocks(new BlockValidator($catalog, $store, $media), new PublicBlocks($catalog, $store, self::createStub(BlogBody::class), $media, new \App\Tests\Support\FixedClock()), $this->budget(1));

        self::assertSame([], $preview(['locale' => 'en', 'blocks' => []], 'a@example.org'));
        self::assertSame([], $preview(['locale' => 'en', 'blocks' => []], 'b@example.org'), 'Another account has its own budget.');
        $this->expectException(Rejected::class);
        $preview(['locale' => 'en', 'blocks' => []], 'a@example.org');
    }

    private function budget(int $limit): RateLimiterFactory
    {
        return new RateLimiterFactory(['id' => 'blocks_preview', 'policy' => 'sliding_window', 'limit' => $limit, 'interval' => '1 minute'], new InMemoryStorage());
    }
}
