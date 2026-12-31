<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\LegalContent;
use App\Core\Site\Application\LegalRevisions;
use App\Core\Site\Domain\LegalRevision;
use App\Core\Site\Infrastructure\Persistence\RevisionLegalContent;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class RevisionLegalContentTest extends TestCase
{
    private const string AT = '2026-11-05T10:00:00Z';

    public function testThePublishedRevisionWinsOverTheFileOfTheSameLocale(): void
    {
        $file = ['markdown' => 'FILE', 'updatedAt' => new \DateTimeImmutable('@0'), 'template' => true];
        $found = $this->content([$this->revision('imprint', 'de')], $file)->find('de', 'legal-notice');

        self::assertSame("# Own title\n\nOwn body\n", $found['markdown'] ?? null);
        self::assertEquals(new \DateTimeImmutable(self::AT), $found['updatedAt'] ?? null);
        self::assertFalse($found['template'] ?? true);
    }

    public function testWithoutAPublishedRevisionTheFileIsTheSourceUnchanged(): void
    {
        $file = ['markdown' => 'FILE', 'updatedAt' => new \DateTimeImmutable('@0'), 'template' => true];
        $content = $this->content([$this->revision('imprint', 'de')], $file);

        self::assertSame($file, $content->find('en', 'legal-notice'), 'Another locale');
        self::assertSame($file, $content->find('de', 'privacy'), 'Another kind');
        self::assertSame($file, $content->find('de', 'only-en'), 'A page that is not a legal document');
        self::assertSame($file, $content->find('xx', 'legal-notice'), 'An unknown locale');
    }

    public function testATermsRevisionCountsAsADocumentWhenNoFileExists(): void
    {
        self::assertNotNull($this->content([$this->revision('terms', 'en')], null)->find('en', 'terms'));
        self::assertNull($this->content([], null)->find('en', 'terms'));
    }

    public function testLabelsComeFromTheFiles(): void
    {
        self::assertSame('file-label', $this->content([], null)->labels('de')['empty']);
    }

    private function revision(string $kind, string $locale, string $state = LegalRevision::PUBLISHED): LegalRevision
    {
        $at = new \DateTimeImmutable(self::AT);

        return new LegalRevision('id', $kind, $locale, 1, $state, LegalRevision::PUBLISHED === $state ? 1 : null, 'Own title', "Own body\n", 'author', 2, $at, LegalRevision::PUBLISHED === $state ? $at : null);
    }

    /**
     * @param list<LegalRevision> $live
     * @param array{
     *     markdown: string,
     *     updatedAt: \DateTimeImmutable,
     *     template: bool,
     * }|null $file
     */
    private function content(array $live, ?array $file): RevisionLegalContent
    {
        $revisions = new readonly class($live) implements LegalRevisions {
            /** @param list<LegalRevision> $live */
            public function __construct(private array $live)
            {
            }

            public function published(string $kind, string $locale): ?LegalRevision
            {
                foreach ($this->live as $revision) {
                    if ($revision->kind === $kind && $revision->locale === $locale && null !== $revision->live) {
                        return $revision;
                    }
                }

                return null;
            }

            public function find(string $id): ?LegalRevision
            {
                return null;
            }

            public function current(): array
            {
                return [];
            }

            public function history(string $kind, string $locale): array
            {
                return [];
            }

            public function addDraft(string $kind, string $locale, string $title, string $body, string $authorId, \DateTimeImmutable $now, ?int $expectedBase = null): LegalRevision
            {
                throw new \LogicException('read only');
            }

            public function reviseDraft(string $id, int $expectedVersion, string $title, string $body, \DateTimeImmutable $now): LegalRevision
            {
                throw new \LogicException('read only');
            }

            public function publish(string $id, int $expectedVersion, \DateTimeImmutable $now): LegalRevision
            {
                throw new \LogicException('read only');
            }
        };
        $files = new readonly class($file) implements LegalContent {
            /**
             * @param array{
             *     markdown: string,
             *     updatedAt: \DateTimeImmutable,
             *     template: bool,
             * }|null $file
             */
            public function __construct(private ?array $file)
            {
            }

            public function find(string $locale, string $slug): ?array
            {
                return $this->file;
            }

            public function labels(string $locale): array
            {
                return ['empty' => 'file-label', 'legalForm' => []];
            }
        };

        return new RevisionLegalContent($revisions, $files);
    }
}
