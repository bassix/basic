<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Site\Domain\LegalRevision;

/**
 * The write side of the legal documents (SR-07, `legal.write` and `legal.publish`): create a draft, revise it, publish
 * it. Every write goes through the compare-and-set repository; a lost race is a {@see LegalVersionConflict}, never a
 * silent overwrite. The body must not start its own `#` heading: the title is the one h1 of the page, a second one
 * would break the page outline, so it is refused here (judged on the rendered HTML) instead of being rewritten behind the editor's back.
 *
 * @phpstan-import-type Revision from ReadLegalDocuments
 */
final readonly class WriteLegalDocuments
{
    public function __construct(private LegalRevisions $revisions, private ReadLegalDocuments $read, private Clock $clock, private LegalMarkdown $markdown)
    {
    }

    /**
     * @param int|null $expectedBase the live revision the editor started from (0: none); null keeps the base that is live now
     *
     * @return Revision
     */
    public function create(string $kind, string $locale, string $title, string $body, string $authorId, ?int $expectedBase = null): array
    {
        if (!\in_array($kind, ReadLegalDocuments::KINDS, true) || !\in_array($locale, ReadLegalDocuments::LOCALES, true)) {
            throw new UnknownLegalDocument();
        }
        $this->check($title, $body);

        try {
            return $this->shown($this->revisions->addDraft($kind, $locale, $title, $body, $authorId, $this->clock->now(), $expectedBase));
        } catch (LegalRevisionConflict $conflict) {
            throw new LegalVersionConflict(null, $this->live($kind, $locale), $conflict);
        }
    }

    /** @return Revision */
    public function revise(string $id, int $expectedVersion, string $title, string $body): array
    {
        $current = $this->revisions->find($id) ?? throw new UnknownLegalDocument();
        $this->check($title, $body);

        try {
            return $this->shown($this->revisions->reviseDraft($id, $expectedVersion, $title, $body, $this->clock->now()));
        } catch (LegalRevisionConflict $conflict) {
            throw $this->conflict($current, $conflict);
        }
    }

    /** @return Revision */
    public function publish(string $id, int $expectedVersion): array
    {
        $current = $this->revisions->find($id) ?? throw new UnknownLegalDocument();

        try {
            return $this->shown($this->revisions->publish($id, $expectedVersion, $this->clock->now()));
        } catch (LegalRevisionConflict $conflict) {
            throw $this->conflict($current, $conflict);
        }
    }

    private function conflict(LegalRevision $seen, LegalRevisionConflict $conflict): LegalVersionConflict
    {
        return new LegalVersionConflict($this->revisions->find($seen->id)?->lockVersion, $this->live($seen->kind, $seen->locale), $conflict);
    }

    private function live(string $kind, string $locale): int
    {
        return $this->revisions->published($kind, $locale)->version ?? 0;
    }

    /**
     * @return Revision
     */
    private function shown(LegalRevision $revision): array
    {
        return $this->read->revision($revision->id) ?? throw new UnknownLegalDocument();
    }

    /**
     * Placeholders disappear when they are empty or unknown, which can join a heading marker to the line before, so the
     * body is cleaned like the pipeline does and rendered with every placeholder gone and with every placeholder replaced by text.
     */
    private function hasHeading(string $body): bool
    {
        return array_any(['', 'x'], fn (string $filler): bool => str_contains($this->markdown->render(preg_replace('/\{\{\s*[A-Za-z0-9_.-]{1,64}\s*\}\}/', $filler, $body) ?? $body)['html'], '<h1'));
    }

    private function check(string $title, string $body): void
    {
        $violations = [];

        if ('' === trim($title)) {
            $violations[] = ['field' => 'title', 'code' => 'required'];
        } elseif (mb_strlen($title) > LegalRevision::MAX_TITLE || 1 === preg_match('/[\p{Cc}\x{2028}\x{2029}]/u', $title) || !mb_check_encoding($title, 'UTF-8')) {
            $violations[] = ['field' => 'title', 'code' => 'invalid'];
        }

        if ('' === trim($body)) {
            $violations[] = ['field' => 'body', 'code' => 'required'];
        } elseif (\strlen($body) > LegalRevision::MAX_BODY_BYTES || !mb_check_encoding($body, 'UTF-8')) {
            $violations[] = ['field' => 'body', 'code' => 'invalid'];
        } elseif ($this->hasHeading($body)) {
            // decided on the rendered output, so block quotes, lists, setext headings and any line ending count alike
            $violations[] = ['field' => 'body', 'code' => 'heading'];
        }

        if ([] !== $violations) {
            throw new LegalContentRefused($violations);
        }
    }
}
