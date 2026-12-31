<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\LegalRevision;
use App\Core\Site\Domain\Settings;

/**
 * The read side of the legal documents for the admin (SR-07, `legal.read`): every kind in every language with the
 * published revision and the latest draft, the history of one document and one revision, drafts included. Revisions
 * leave as plain arrays with formatted UTC times; a list never carries a body. A draft is `outdated` when the revision that is live
 * now is not the one it was based on.
 *
 * @phpstan-type Revision array{id: string, kind: string, locale: string, revision: int, version: int, state: string, live: bool, outdated: bool, baseRevision: int, title: string, body: ?string, authorId: string, createdAt: string, updatedAt: string, publishedAt: ?string}
 */
final readonly class ReadLegalDocuments
{
    public const array KINDS = LegalRevision::KINDS;

    public const array LOCALES = Settings::LOCALES;

    public function __construct(private LegalRevisions $revisions)
    {
    }

    /** @return list<array{kind: string, locale: string, published: Revision|null, draft: Revision|null, changedAt: ?string}> */
    public function overview(): array
    {
        $byDocument = [];

        foreach ($this->revisions->current() as $revision) {
            $byDocument[$revision->kind . '/' . $revision->locale][null !== $revision->live ? 'published' : 'draft'] = $revision;
        }
        $items = [];

        foreach (self::KINDS as $kind) {
            foreach (self::LOCALES as $locale) {
                $published = $byDocument[$kind . '/' . $locale]['published'] ?? null;
                $draft = $byDocument[$kind . '/' . $locale]['draft'] ?? null;
                $live = $published->version ?? 0;
                $changes = array_filter([$published?->changedAt(), $draft?->changedAt()]);

                $items[] = [
                    'kind'      => $kind,
                    'locale'    => $locale,
                    'published' => $published instanceof LegalRevision ? $this->record($published, $live, false) : null,
                    'draft'     => $draft instanceof LegalRevision ? $this->record($draft, $live, false) : null,
                    'changedAt' => [] === $changes ? null : $this->utc(max($changes)),
                ];
            }
        }

        return $items;
    }

    /** @return list<Revision>|null newest first, without bodies; null for a kind or language that does not exist */
    public function history(string $kind, string $locale): ?array
    {
        if (!\in_array($kind, self::KINDS, true) || !\in_array($locale, self::LOCALES, true)) {
            return null;
        }
        $live = $this->revisions->published($kind, $locale)->version ?? 0;

        return array_map(fn (LegalRevision $revision): array => $this->record($revision, $live, false), $this->revisions->history($kind, $locale));
    }

    /** @return Revision|null */
    public function revision(string $id): ?array
    {
        $revision = $this->revisions->find($id);

        return $revision instanceof LegalRevision ? $this->record($revision, $this->revisions->published($revision->kind, $revision->locale)->version ?? 0, true) : null;
    }

    /** @return Revision */
    private function record(LegalRevision $revision, int $live, bool $withBody): array
    {
        return [
            'id'           => $revision->id,
            'kind'         => $revision->kind,
            'locale'       => $revision->locale,
            'revision'     => $revision->version,
            'version'      => $revision->lockVersion,
            'state'        => $revision->state,
            'live'         => null !== $revision->live,
            'outdated'     => LegalRevision::DRAFT === $revision->state && $revision->baseVersion !== $live,
            'baseRevision' => $revision->baseVersion,
            'title'        => $revision->title,
            'body'         => $withBody ? $revision->body : null,
            'authorId'     => $revision->authorId,
            'createdAt'    => $this->utc($revision->createdAt),
            'updatedAt'    => $this->utc($revision->changedAt()),
            'publishedAt'  => $revision->publishedAt instanceof \DateTimeImmutable ? $this->utc($revision->publishedAt) : null,
        ];
    }

    private function utc(\DateTimeImmutable $at): string
    {
        return $at->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z');
    }
}
