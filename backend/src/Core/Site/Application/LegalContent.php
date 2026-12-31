<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/**
 * Source of legal Markdown (`content/project/legal/` before `content/legal/`). `template` is true only for the shipped
 * starter file; project files and published revisions own their text and return false.
 */
interface LegalContent
{
    /**
     * @return array{
     *     markdown: string,
     *     updatedAt: \DateTimeImmutable,
     *     template: bool,
     * }|null null for an invalid locale or slug, and for a missing page
     */
    public function find(string $locale, string $slug): ?array;

    /**
     * The display labels of a locale (`labels.json` next to the pages; the project file wins per key): `empty` is the
     * marker of an empty row in the admin preview, `legalForm` maps the legal-form values to their names.
     *
     * @return array{empty: string, legalForm: array<string, string>}
     */
    public function labels(string $locale): array;
}
