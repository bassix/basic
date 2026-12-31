<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailIntentId;
use App\Core\Shared\Application\SetContext;
use Symfony\Component\Uid\Uuid;

/**
 * Pure inventory, never a loader. Adopters must retain VERSION and the first-load UTC anchor in durable ownership
 * receipts, including on recovery; completed reruns preserve edits, deletions and lifts, never refill or redate.
 * Persist only terminal accepted/failed intents with empty/non-restorable payloads, no tokens, prepared bytes or transport snapshots.
 * No dispatch requests, archive jobs or Messenger jobs may be constructed. Persistence and retry exclusion belong
 * to the adopters' tests; this plan alone does not load data or prove that a real retry selects zero recipients.
 *
 * `key` is the namespaced natural/ownership key; `links` contains only preplanned entity IDs.
 * `data` contains scalar domain values, not serialized notification requests. Media readiness requires the real pipeline.
 *
 * @phpstan-type Entry array{id: string, key: string, at: \DateTimeImmutable, data: array<string, string>, links: array<string, string>}
 */
final readonly class QaVolumePlan
{
    public const int VERSION = 1;
    public const string OWNER = 'qa-volume-v1';

    private const string UUID_NAMESPACE = 'b3a6f0de-5c1e-5a3f-9d3b-6c1f2a0e7d41';
    private const array WORDS = [
        'suppression' => ['Suppression', 'Sperre', 'Blokada', 'Blocage', 'Bloqueo', 'Blokkering', 'Blocco'],
        'mail'        => ['Mail', 'Nachricht', 'Wiadomość', 'Message', 'Correo', 'Bericht', 'Messaggio'],
        'folder'      => ['Folder', 'Ordner', 'Folder testowy', 'Dossier', 'Carpeta', 'Map', 'Cartella'],
        'asset'       => ['Image', 'Bild', 'Obraz', 'Image de test', 'Imagen', 'Afbeelding', 'Immagine'],
        'group'       => ['Group', 'Gruppe', 'Grupa stron', 'Groupe de pages', 'Grupo de páginas', 'Paginagroep', 'Gruppo di pagine'],
        'content'     => ['Page', 'Seite', 'Strona', 'Page de test', 'Página', 'Pagina', 'Pagina di prova'],
    ];
    private const array DESCRIPTIONS = ['Synthetic acceptance data.', 'Synthetische Abnahmedaten.', 'Syntetyczne dane odbiorowe.', 'Données synthétiques de recette.', 'Datos sintéticos de aceptación.', 'Synthetische acceptatiegegevens.', 'Dati sintetici di collaudo.'];
    public \DateTimeImmutable $anchor;

    public function __construct(\DateTimeImmutable $anchor)
    {
        if (0 !== $anchor->getOffset()) {
            throw new \InvalidArgumentException('The QA volume anchor must be UTC.');
        }
        $this->anchor = $anchor->setTimezone(new \DateTimeZone('UTC'));
    }

    public function uuid(string $kind, string $key): string
    {
        return Uuid::v5(Uuid::fromString(self::UUID_NAMESPACE), self::OWNER . ':' . $kind . ':' . $key)->toRfc4122();
    }

    /** @return array<string, string> */
    public function labels(string $kind, int $number): array
    {
        $words = self::WORDS[$kind] ?? null;

        foreach (ContentSetSections::declarations() as $class) {
            $words ??= $class::QA_WORDS[$kind] ?? null;
        }

        if (null === $words) {
            throw new \InvalidArgumentException('Unknown QA copy kind.');
        }
        $labels = [];

        foreach (BlogContent::LOCALES as $index => $locale) {
            $labels[$locale] = '[QA] ' . $words[$index] . ' ' . sprintf('%03d', $number);
        }

        return $labels;
    }

    /**
     * Shared numbered copy for content, history and media title/alt/caption metadata.
     *
     * @return array<string, array{title: string, body: string, slug: string, alt: string, caption: string}>
     */
    public function metadata(string $kind, int $number): array
    {
        $metadata = [];
        $labels = $this->labels($kind, $number);

        foreach (BlogContent::LOCALES as $index => $locale) {
            $body = '[QA] ' . self::DESCRIPTIONS[$index];
            $metadata[$locale] = ['title' => $labels[$locale], 'body' => $body, 'slug' => self::OWNER . '-' . $kind . '-' . $number . '-' . $locale, 'alt' => $labels[$locale], 'caption' => $body];
        }

        return $metadata;
    }

    /** @return array<string, list<Entry>> */
    public function inventories(): array
    {
        $rows = ['suppression' => []];

        for ($n = 1; $n <= 230; ++$n) {
            $rows['suppression'][] = $this->entry('suppression', (string) $n, ['address' => $this->address('suppression', $n), 'status' => $n <= 225 ? 'active' : 'lifted', 'reason' => 'manual', 'statusCode' => '5.1.1']);
        }

        $history = ['intent' => [], 'event' => [], 'report' => []];
        $mail = function (string $key, string $occasion, string $ref, string $address, string $outcome, int $age, array $links) use (&$history): void {
            $this->mail($history, $key, $occasion, $ref, $address, $outcome, $age, $links);
        };
        $ctx = new SetContext(self::OWNER, SetContext::INVENTORY, $this->anchor, $this->uuid(...));

        foreach (ContentSetSections::declarations() as $class) {
            foreach ($class::inventory($ctx, BlogContent::LOCALES, $this->entry(...), $this->address(...), $mail) as $kind => $entries) {
                if (isset($rows[$kind]) || isset($history[$kind])) {
                    throw new \LogicException('Duplicate inventory kind: ' . $kind);
                }
                $rows[$kind] = $entries;
            }
        }
        $rows += $history;

        $rows += array_fill_keys(['folder', 'asset', 'group', 'content', 'translation', 'placement', 'navigation'], []);

        for ($n = 1; $n <= 120; ++$n) {
            $this->mail($rows, 'standalone:' . $n, 'contact-confirmation', $this->uuid('mail-record', (string) $n), $this->address('mail', $n), 0 === $n % 4 ? 'failed' : 'accepted', (2 + $n % 19) * 86400);
        }

        foreach (['root' => null, 'broad' => 'root', 'nested' => 'broad', 'empty' => 'root'] as $key => $parent) {
            $rows['folder'][] = $this->entry('folder', $key, links: null === $parent ? [] : ['folder' => $this->uuid('folder', $parent)]);
        }

        for ($n = 1; $n <= 150; ++$n) {
            $rows['asset'][] = $this->entry('asset', (string) $n, ['status' => 'ready', 'mediaKey' => self::OWNER . '-asset-' . $n], ['folder' => $this->uuid('folder', $n <= 110 ? 'broad' : 'nested')]);
        }
        $rows['group'][] = $this->entry('group', 'root', ['visible' => 'false']);
        $rows['group'][] = $this->entry('group', 'nested', ['visible' => 'false'], ['group' => $this->uuid('group', 'root')]);

        for ($n = 1; $n <= 80; ++$n) {
            $key = (string) $n;
            $rows['content'][] = $this->entry('content', $key, ['kind' => 'page', 'status' => 'draft']);
            $rows['placement'][] = $this->entry('placement', $key, ['kind' => 'page', 'published' => 'false'], ['content' => $this->uuid('content', $key), 'navigation' => $this->uuid('navigation', $key)]);
            $rows['navigation'][] = $this->entry('navigation', $key, ['kind' => 'managed', 'visible' => 'false'], ['placement' => $this->uuid('placement', $key), 'group' => $this->uuid('group', 'nested')]);

            foreach (BlogContent::LOCALES as $locale) {
                $rows['translation'][] = $this->entry('translation', $key . ':' . $locale, ['locale' => $locale], ['content' => $this->uuid('content', $key)]);
            }
        }

        return $rows;
    }

    /**
     * @param array<string, list<Entry>> $rows
     * @param array<string, string>      $links
     */
    private function mail(array &$rows, string $key, string $occasion, string $recordId, string $address, string $outcome, int $age, array $links = []): void
    {
        $intent = $this->entry('intent', $key, ['occasion' => $occasion, 'recordId' => $recordId, 'role' => 'visitor', 'address' => $address, 'status' => 'failed' === $outcome ? 'failed' : 'accepted', 'outcome' => $outcome], $links, $age);
        // Use the domain's deterministic mail ID, not queueWithId (which accepts only UUID v4/v7).
        $intent['id'] = MailIntentId::derive($occasion, $recordId, 'visitor', $address);
        $rows['intent'][] = $intent;
        $rows['event'][] = $this->entry('event', $key, ['phase' => 'sending', 'outcome' => $intent['data']['status']], ['intent' => $intent['id']], $age);

        if (\in_array($outcome, ['bounced', 'delayed'], true)) {
            $rows['report'][] = $this->entry('report', $key, ['address' => $address, 'outcome' => 'bounced' === $outcome ? MailDeliveryReport::HARD : MailDeliveryReport::DELAYED, 'statusCode' => 'bounced' === $outcome ? '5.1.1' : '4.2.0'], ['intent' => $intent['id']], $age - 60);
            $rows['event'][] = $this->entry('event', $key . ':delivery', ['phase' => 'delivery', 'outcome' => $outcome], ['intent' => $intent['id']], $age - 60);
        }
    }

    /**
     * @param array<string, string> $data
     * @param array<string, string> $links
     *
     * @return Entry
     */
    private function entry(string $kind, string $key, array $data = [], array $links = [], int $age = 1728000): array
    {
        return ['id' => $this->uuid($kind, $key), 'key' => self::OWNER . ':' . $kind . ':' . $key, 'at' => $this->anchor->modify('-' . $age . ' seconds'), 'data' => $data, 'links' => $links];
    }

    private function address(string $kind, int $number): string
    {
        return self::OWNER . '-' . $kind . '-' . $number . '@example.invalid';
    }
}
