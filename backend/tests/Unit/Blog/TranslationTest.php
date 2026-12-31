<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class TranslationTest extends TestCase
{
    private const string ID = '019a5ba0-0000-7000-8000-000000000002';

    public function testSeoUsesExplicitFieldsAndFallsBackForNullOrBlankFields(): void
    {
        $default = $this->post();
        $blank = $this->post(seoTitle: ' ', metaDescription: '');
        $explicit = $this->post(seoTitle: 'Search title', metaDescription: 'Search description', noindex: true, nofollow: true);

        self::assertSame(['title' => 'Title', 'description' => 'Excerpt', 'noindex' => false, 'nofollow' => false], $default->seo());
        self::assertSame($default->seo(), $blank->seo());
        self::assertSame(['title' => 'Search title', 'description' => 'Search description', 'noindex' => true, 'nofollow' => true], $explicit->seo());
    }

    /** @return iterable<string, array{string, string}> */
    public static function invalidSlugs(): iterable
    {
        yield 'unknown locale' => ['xx', 'post'];

        yield 'empty slug' => ['en', ''];

        yield 'uppercase' => ['en', 'Post'];

        yield 'path traversal' => ['en', '../post'];

        yield 'control character' => ['en', "post\n"];

        yield 'duplicate separator' => ['en', 'a--b'];

        yield 'leading separator' => ['en', '-a'];

        yield 'trailing separator' => ['en', 'a-'];

        yield 'too long' => ['en', str_repeat('a', 161)];
    }

    #[DataProvider('invalidSlugs')]
    public function testInvalidLocaleOrSlugIsRejected(string $locale, string $slug): void
    {
        $this->expectException(\InvalidArgumentException::class);

        BlogContent::translation($locale, $slug);
    }

    /** @return iterable<string, array{array{title?: string, excerpt?: string, bodyMarkdown?: string, seoTitle?: string, metaDescription?: string}}> */
    public static function invalidTranslations(): iterable
    {
        yield 'blank title' => [['title' => ' ']];

        yield 'long title' => [['title' => str_repeat('x', 201)]];

        yield 'multiline title' => [['title' => "Title\nline"]];

        yield 'unicode line separator' => [['title' => "Title\u{2028}line"]];

        yield 'malformed unicode' => [['title' => "Title\xff"]];

        yield 'long excerpt' => [['excerpt' => str_repeat('x', 301)]];

        yield 'blank body' => [['bodyMarkdown' => ' ']];

        yield 'long body' => [['bodyMarkdown' => str_repeat('x', 262145)]];

        yield 'malformed body' => [['bodyMarkdown' => "text\xff"]];

        yield 'long SEO title' => [['seoTitle' => str_repeat('x', 201)]];

        yield 'long meta description' => [['metaDescription' => str_repeat('x', 161)]];
    }

    /** @param array{title?: string, excerpt?: string, bodyMarkdown?: string, seoTitle?: string, metaDescription?: string} $replace */
    #[DataProvider('invalidTranslations')]
    public function testInvalidPostContentIsRejected(array $replace): void
    {
        $this->expectException(\InvalidArgumentException::class);

        new PostTranslation(self::ID, self::ID, 'en', $replace['title'] ?? 'Title', 'post', $replace['excerpt'] ?? 'Excerpt', $replace['bodyMarkdown'] ?? 'Body', $replace['seoTitle'] ?? null, $replace['metaDescription'] ?? null);
    }

    public function testSevenLocalesAndContentBoundsAreAccepted(): void
    {
        foreach (BlogContent::LOCALES as $locale) {
            $translation = new PostTranslation(self::ID, self::ID, $locale, str_repeat('é', 200), str_repeat('a', 160), str_repeat('é', 300), str_repeat('x', 262144));
            self::assertSame($locale, $translation->locale);
            self::assertSame(200, mb_strlen($translation->title));
        }
    }

    public function testMarkdownSourceIsPreservedForTheSharedRenderer(): void
    {
        $source = "## Heading\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>";

        self::assertSame($source, $this->post(body: $source)->bodyMarkdown);
    }

    public function testCategoryHasTranslatedNameSlugAndOrder(): void
    {
        $term = new Term(Term::DEFAULT_ID, 12);
        $translation = new TermTranslation(self::ID, $term->id, 'de', 'Blog', 'blog');

        self::assertSame(12, $term->sortOrder);
        self::assertSame([$term->id, 'de', 'Blog', 'blog'], [$translation->termId, $translation->locale, $translation->name, $translation->slug]);
    }

    /** @return iterable<string, array{int}> */
    public static function invalidOrders(): iterable
    {
        yield 'negative' => [-1];

        yield 'overflow' => [32768];
    }

    #[DataProvider('invalidOrders')]
    public function testInvalidCategoryOrderIsRejected(int $order): void
    {
        $this->expectException(\InvalidArgumentException::class);

        new Term(Term::DEFAULT_ID, $order);
    }

    private function post(string $body = 'Body', ?string $seoTitle = null, ?string $metaDescription = null, bool $noindex = false, bool $nofollow = false): PostTranslation
    {
        return new PostTranslation(self::ID, self::ID, 'en', 'Title', 'post', 'Excerpt', $body, $seoTitle, $metaDescription, $noindex, $nofollow);
    }
}
