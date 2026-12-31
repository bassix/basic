<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\LegalRevision;

/**
 * Renders a stored revision, a draft included, for the editor (SR-07): the same pipeline as the public page
 * (`GetLegalPage::render`: placeholder allowlist, sanitizer, contact masking). Nothing is cached or stored.
 */
final readonly class PreviewLegalDocument
{
    public function __construct(private LegalRevisions $revisions, private GetLegalPage $legal)
    {
    }

    /** @return array{id: string, kind: string, locale: string, slug: string, title: string, bodyHtml: string, updatedAt: string, damagedComment: bool}|null null while operator or site data are not set up */
    public function __invoke(string $id): ?array
    {
        $revision = $this->revisions->find($id) ?? throw new UnknownLegalDocument();
        $page = $this->legal->render(
            $revision->locale,
            LegalRevision::SLUGS[$revision->kind],
            '# ' . $revision->title . "\n\n" . $revision->body,
            $revision->changedAt(),
            template: false,
        );

        return null === $page ? null : ['id' => $revision->id, 'kind' => $revision->kind, 'locale' => $revision->locale, ...$page];
    }
}
