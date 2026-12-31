<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Site\Application\LegalContent;
use App\Core\Site\Application\LegalRevisions;
use App\Core\Site\Domain\Settings;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * The runtime source of the legal pages (SR-07): the published revision of a document wins over the file template of the
 * same locale; without one the file stays the source and the result is unchanged. A draft is never read, only
 * `LegalRevisions::published()`. The revision is handed on as Markdown (`# title`, blank line, body), so the rendering
 * pipeline (placeholder allowlist, sanitizer, contact masking) and the locale fallback of `GetLegalPage` apply as before:
 * the requested locale first (revision, then file), and only when it has neither, `en` (revision, then file).
 */
final readonly class RevisionLegalContent implements LegalContent
{
    /** Page names of the legal API and the document kind behind each. */
    private const array KINDS = ['legal-notice' => 'imprint', 'privacy' => 'privacy', 'terms' => 'terms'];

    public function __construct(private LegalRevisions $revisions, #[Autowire(service: FilesystemLegalContent::class)] private LegalContent $files)
    {
    }

    public function find(string $locale, string $slug): ?array
    {
        $kind = self::KINDS[$slug] ?? null;
        $revision = null !== $kind && \in_array($locale, Settings::LOCALES, true) ? $this->revisions->published($kind, $locale) : null;

        if (!$revision instanceof \App\Core\Site\Domain\LegalRevision || !$revision->publishedAt instanceof \DateTimeImmutable) {
            return $this->files->find($locale, $slug);
        }

        return [
            'markdown'  => '# ' . $revision->title . "\n\n" . $revision->body,
            'updatedAt' => $revision->publishedAt,
            'template'  => false,
        ];
    }

    public function labels(string $locale): array
    {
        return $this->files->labels($locale);
    }
}
