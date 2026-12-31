<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\Term;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class PostTest extends TestCase
{
    private const string ID = '019a5ba0-0000-7000-8000-000000000002';

    /** @return iterable<string, array{?\DateTimeImmutable}> */
    public static function draftPublicationDates(): iterable
    {
        yield 'no publication date' => [null];

        yield 'past publication date' => [new \DateTimeImmutable('2031-03-01T00:00:00Z')];

        yield 'future publication date' => [new \DateTimeImmutable('2031-03-05T00:00:00Z')];
    }

    #[DataProvider('draftPublicationDates')]
    public function testDraftIsPrivateRegardlessOfPublicationDate(?\DateTimeImmutable $publishedAt): void
    {
        $post = new Post(self::ID, [Term::DEFAULT_ID], publishedAt: $publishedAt);

        self::assertFalse($post->isPublic(new \DateTimeImmutable('2031-03-04T10:00:00Z')));
    }

    public function testPublicationOnSaveTransitions(): void
    {
        $now = new \DateTimeImmutable('2031-03-04T10:00:00Z');
        $past = $now->modify('-1 day');
        $future = $now->modify('+1 day');
        $draft = new Post(self::ID, []);
        $live = new Post(self::ID, [], 'published', $past);
        $scheduled = new Post(self::ID, [], 'published', $future);
        $expired = new Post(self::ID, [], 'published', $past, visibleUntil: $now);
        $after = [
            'draft'         => $draft,
            'live'          => $live,
            'corrected'     => new Post(self::ID, [], 'published', $past->modify('-1 day')),
            'future date'   => $scheduled,
            'new period'    => new Post(self::ID, [], 'published', $past, visibleFrom: $now, visibleUntil: $future),
            'future period' => new Post(self::ID, [], 'published', $past, visibleFrom: $future),
            'expired'       => $expired,
        ];

        foreach ([
            'new'       => [null, [false, true, true, true, true, true, false]],
            'draft'     => [$draft, [false, true, true, true, true, true, false]],
            'scheduled' => [$scheduled, [false, true, true, true, true, true, false]],
            'live'      => [$live, [false, false, false, true, false, true, false]],
            'expired'   => [$expired, [false, true, true, true, true, true, false]],
        ] as $before => [$previous, $expected]) {
            foreach (array_combine(array_keys($after), $expected) as $state => $publishes) {
                self::assertSame($publishes, $after[$state]->publishesOnSave($previous, $now), $before . ' to ' . $state);
            }
        }
    }

    public function testVisibilityIncludesTheExactPublicationInstantAndExcludesTheFuture(): void
    {
        $at = new \DateTimeImmutable('2031-03-04T10:00:00Z');
        $post = new Post(self::ID, [Term::DEFAULT_ID], 'published', $at);

        self::assertFalse($post->isPublic($at->modify('-1 second')));
        self::assertTrue($post->isPublic($at));
        self::assertTrue($post->isPublic($at->modify('+1 second')));
    }

    public function testPeriodBoundariesAndStatusPrecedence(): void
    {
        $from = new \DateTimeImmutable('2031-03-04T10:00:00Z');
        $until = $from->modify('+1 second');
        $post = new Post(self::ID, [], 'published', $from->modify('-1 day'), visibleFrom: $from, visibleUntil: $until);
        self::assertSame('scheduled', $post->publicationState($from->modify('-1 second')));
        self::assertTrue($post->isPublic($from));
        self::assertSame('expired', $post->publicationState($until));
        self::assertFalse($post->isPublic($until->modify('+1 second')));
        self::assertSame('draft', new Post(self::ID, [], visibleUntil: $from)->publicationState($until));
        self::assertSame('scheduled', new Post(self::ID, [], 'published', $until, visibleUntil: $from)->publicationState($from));

        foreach ([$from, $from->modify('-1 second')] as $end) {
            foreach ([Post::class, \App\Core\Content\Domain\Block::class] as $class) {
                try {
                    if (Post::class === $class) {
                        new Post(self::ID, [], visibleFrom: $from, visibleUntil: $end);
                    } else {
                        new \App\Core\Content\Domain\Block(self::ID, 'text', 1, [], [], visibleFrom: $from, visibleUntil: $end);
                    }
                    self::fail('The domain must reject an empty or reversed period.');
                } catch (\InvalidArgumentException $error) {
                    self::assertSame('Invalid visibility period.', $error->getMessage());
                }
            }
        }
    }

    /** @return iterable<string, array{string, list<string>, string, ?\DateTimeImmutable, ?string}> */
    public static function invalidPosts(): iterable
    {
        yield 'invalid id' => ['bad', [Term::DEFAULT_ID], 'draft', null, null];

        yield 'unknown state' => [self::ID, [Term::DEFAULT_ID], 'scheduled', null, null];

        yield 'published without date' => [self::ID, [Term::DEFAULT_ID], 'published', null, null];

        yield 'invalid category reference' => [self::ID, ['bad'], 'draft', null, null];

        yield 'duplicate categories' => [self::ID, [Term::DEFAULT_ID, Term::DEFAULT_ID], 'draft', null, null];

        yield 'too many categories' => [self::ID, array_map(static fn (int $i): string => sprintf('019a5ba0-0000-7000-8000-%012d', $i), range(1, 21)), 'draft', null, null];

        yield 'invalid media reference' => [self::ID, [Term::DEFAULT_ID], 'draft', null, 'bad'];
    }

    /** @param list<string> $categories */
    #[DataProvider('invalidPosts')]
    public function testInvalidStateAndReferencesAreRejected(string $id, array $categories, string $status, ?\DateTimeImmutable $at, ?string $media): void
    {
        $this->expectException(\InvalidArgumentException::class);

        new Post($id, $categories, $status, $at, $media);
    }

    public function testUncategorizedPostsAreValid(): void
    {
        self::assertSame([], new Post(self::ID, [])->categoryIds);
    }

    public function testTrashStateIsSharedByBothKindsAndDefaultsToFalse(): void
    {
        foreach (['page', 'post'] as $kind) {
            self::assertFalse(new Post(self::ID, [], kind: $kind)->trashed);
            $post = new Post(self::ID, [], kind: $kind, trashed: true);
            self::assertTrue($post->trashed);
            self::assertSame('draft', $post->status);
        }
    }

    public function testTeaserMediaIsOptionalAndDoesNotRequireAMediaPackage(): void
    {
        $without = new Post(self::ID, [Term::DEFAULT_ID]);
        $with = new Post(self::ID, [Term::DEFAULT_ID], teaserMediaId: self::ID);

        self::assertNull($without->teaserMediaId);
        self::assertSame(self::ID, $with->teaserMediaId);
    }
}
