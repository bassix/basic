<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SetContext;
use Doctrine\ORM\EntityManagerInterface;

/** Direct historical entities only: no dispatcher, mailer, tokens, transport snapshot or Messenger message.
 * @phpstan-type Record MailIntent|MailEvent|MailDeliveryReport */
final readonly class DemoActivity
{
    private const string PLANNED_MEDIA = '00000000-0000-4000-8000-000000000000';

    public function __construct(private EntityManagerInterface $entities, private Clock $clock, private ContentSetSections $sections, private SetLanguages $languages)
    {
    }

    /** @param array<string, string> $images
     * @param array<string, string>|null $pages */
    public function lists(DemoSet $set, array $images, ?array $pages = null): void
    {
        $this->entities->wrapInTransaction(function () use ($set, $images, $pages): void {
            $this->run($set, 'load', SetContext::INITIAL, $images, $pages);
        });
    }

    /** @param array<string, string> $images
     * @param array<string, string>|null $pages */
    public function load(DemoSet $set, bool $replace = false, array $images = [], ?array $pages = null): void
    {
        if ($set->noActivity) {
            return;
        }

        $history = $this->run($set, 'load', SetContext::ACTIVITY, $images, $pages, $replace);
        $records = $this->records($set, $history);

        if ($replace) {
            $this->removeRecords($records);
        }
        new DemoActivityRecords($this->entities)->stage($set, $records, $history);

        foreach ($records as $record) {
            if (null === $this->entities->find($record::class, $record->id)) {
                $this->entities->persist($record);
            }
        }
        $this->entities->flush();
    }

    /** @param array<string, string> $images
     * @param array<string, string>|null $pages */
    public function prune(DemoSet $set, array $images = [], ?array $pages = null): void
    {
        if ($set->noActivity) {
            return;
        }

        $history = $this->run($set, 'validate', SetContext::INVENTORY, $images, $pages);
        new DemoActivityRecords($this->entities)->prune($set, $this->records($set, $history), $history, function (array $obsolete) use ($set, $images, $pages): void {
            $this->run($set, 'prune', SetContext::ACTIVITY, $images, $pages, obsolete: $obsolete);
        });
    }

    /**
     * @param array<string, string>|null $pages
     * @param list<string>               $removedPages
     * @param bool                       $replace      the load that follows replaces what the set owns, as the loaders of a set do
     *                                                 for the first load and for `--overwrite`: a section then asks whether the
     *                                                 records that are there leave room, with its own ones out of the way. Without
     *                                                 it nothing is written, as in the run that finds the set loaded already.
     */
    public function validate(DemoSet $set, ?array $pages = null, bool $replace = false, array $removedPages = []): void
    {
        $images = array_fill_keys([...array_keys($set->images), ...array_keys($set->gallery), ...array_keys($set->archives)], self::PLANNED_MEDIA);
        $this->run($set, 'validate', SetContext::INITIAL, $images, $pages, $replace, removedPages: $removedPages);

        if (!$set->noActivity) {
            $this->records($set, $this->run($set, 'validate', SetContext::ACTIVITY, $images, $pages, $replace));
        }
    }

    public function remove(DemoSet $set): void
    {
        if ($set->noActivity) {
            return;
        }

        $this->removeRecords($this->records($set, $this->run($set, 'prune', SetContext::REMOVE)));
    }

    /** @param SetContext::* $phase
     * @param array<string, string> $images
     * @param array<string, string>|null $pages
     * @param array<int, list<string>> $obsolete
     * @param list<string> $removedPages */
    private function run(DemoSet $set, string $operation, string $phase, array $images = [], ?array $pages = null, bool $replace = false, array $obsolete = [], array $removedPages = []): SetHistory
    {
        $history = new SetHistory();

        if (null === $pages) {
            $pages = [];

            foreach ($set->contents as $row) {
                $pages[$row['id']] = $set->uuid('page', $row['id']);
            }
        }
        $media = [];

        foreach ($images as $key => $id) {
            $media[$set->mediaKey((string) $key)] = $id;
        }
        $ctx = new SetContext(
            $set->name,
            $phase,
            $this->clock->now(),
            $set->uuid(...),
            $media,
            $pages,
            $replace,
            $obsolete,
            $this->languages->protectedValues(...),
            $history->receipt(...),
            $history->delivery(...),
            owned: fn (int $kind): array => new DemoActivityRecords($this->entities)->owned($set, $kind),
            noActivity: $set->noActivity,
            removedPages: $removedPages,
        );
        $this->sections->run($operation, $set->parts, $ctx);

        return $history;
    }

    /** @param list<Record> $records */
    private function removeRecords(array $records): void
    {
        foreach (array_reverse($records) as $record) {
            $stored = $this->entities->find($record::class, $record->id);

            if (null !== $stored) {
                $this->entities->remove($stored);
            }
        }
        $this->entities->flush();
    }

    /** @return list<Record> */
    private function records(DemoSet $set, SetHistory $history): array
    {
        $records = [];
        $at = $this->clock->now()->modify('-7 days');

        foreach ($set->activity['mails'] as $row) {
            array_push($records, ...$this->mail($set, $row['occasion'], $set->uuid('mail-record', $row['id']), $row['role'], $row['email'], $row['subject'], $row['status'], $at));
        }

        foreach ($history->deliveries as [$occasion, $ref, $address, $subject, $state, $at, $role]) {
            array_push($records, ...$this->mail($set, $occasion, $ref, 'contact-operator' === $occasion ? 'operator' : $role, $address, $subject, $state, $at));
        }

        return $records;
    }

    /** @return list<MailIntent|MailEvent|MailDeliveryReport> */
    private function mail(DemoSet $set, string $occasion, string $recordId, string $role, string $address, string $subject, string $state, \DateTimeImmutable $at): array
    {
        $intent = MailIntent::queue($occasion, $recordId, $role, $address, [], $at);
        $intent->claim('demo', $at, 60);
        $intent->recordSubject($subject);

        if ('failed' === $state) {
            // No restorable notification or prepared bytes; never dispatched.
            $intent->failEvidence('snapshot_unavailable');
        } else {
            $intent->accept($at->modify('+1 hour'));
        }
        $records = [$intent, new MailEvent($set->uuid('mail-event', $intent->id . ':sending'), $intent->id, 'sending', $intent->status()->value, $at->modify('+1 hour'))];

        if (\in_array($state, ['bounced', 'delayed'], true)) {
            $code = 'bounced' === $state ? '5.1.1' : '4.2.0';
            $records[] = new MailDeliveryReport($set->uuid('mail-report', $intent->id), hash('sha256', $intent->id), $intent->id, $address, 'bounced' === $state ? MailDeliveryReport::HARD : MailDeliveryReport::DELAYED, $code, $at->modify('+2 hours'));
            $records[] = new MailEvent($set->uuid('mail-event', $intent->id . ':delivery'), $intent->id, 'delivery', $state, $at->modify('+2 hours'), $code);
        }

        return $records;
    }
}
