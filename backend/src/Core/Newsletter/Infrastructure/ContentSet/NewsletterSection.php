<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\ContentSet;

use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\ListMembership;
use App\Core\Newsletter\Domain\NewsletterErasure;
use App\Core\Newsletter\Domain\NewsletterHold;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Segment;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Newsletter\Infrastructure\Persistence\DoctrineSubscribers;
use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\ORM\EntityManagerInterface;

/** @phpstan-type Record Subscriber|ConsentRecord|NewsletterList|ListMembership|Segment|Campaign|CampaignRecipient */
final readonly class NewsletterSection implements ContentSetSection
{
    /**
     * Accepted without report / failed / bounced / delayed; reports are not proof of inbox delivery.
     * Oldest first: the newer campaigns have 215 accepted mails with only two hard bounces,
     * keeping the bounce-heavy oldest campaign outside the safety stop's newest-200 window.
     */
    public const array OUTCOMES = [[180, 30, 20, 10], [169, 55, 1, 15], [19, 210, 1, 10]];

    public const array QA_SEEDS = [DefaultNewsletterListSeeder::RECEIPT => 'the default newsletter list'];

    public const array QA_WORDS = [
        'subscriber' => ['Subscriber', 'Abonnement', 'Subskrybent', 'Abonnement', 'Suscripción', 'Abonnement', 'Iscrizione'],
        'list'       => ['List', 'Liste', 'Lista', 'Liste', 'Lista', 'Lijst', 'Elenco'],
        'segment'    => ['Segment', 'Zielgruppe', 'Grupa', 'Groupe', 'Grupo', 'Doelgroep', 'Gruppo'],
        'campaign'   => ['Campaign', 'Kampagne', 'Kampania', 'Campagne', 'Campaña', 'Campagne', 'Campagna'],
    ];

    /** Stable activity receipt numbers, parents first. */
    private const array TYPES = [
        3 => NewsletterList::class,
        Subscriber::class,
        ListMembership::class,
        ConsentRecord::class,
        Segment::class,
        Campaign::class,
        CampaignRecipient::class,
    ];

    public function __construct(private EntityManagerInterface $entities)
    {
    }

    public static function summary(): array
    {
        $lines = [];

        foreach (self::OUTCOMES as $index => $outcomes) {
            $lines[] = sprintf('campaign %s accepted without report/failed/bounced/delayed: %s', ['A', 'B', 'C'][$index], implode('/', $outcomes));
        }

        return $lines;
    }

    public static function read(string $directory, string $name, string $receipt, array $locales): SetData
    {
        return SetActivity::read($directory, $name, $receipt, $locales);
    }

    public static function inventory(SetContext $ctx, array $locales, \Closure $entry, \Closure $address, \Closure $mail): array
    {
        $format = new SetFormat();
        $rows = array_fill_keys(['subscriber', 'consent', 'list', 'membership', 'segment', 'campaign', 'recipient'], []);

        for ($n = 1; $n <= 300; ++$n) {
            $status = $n <= 240 ? 'confirmed' : ['pending', 'unsubscribed', 'bounced', 'blocked'][intdiv($n - 241, 15)];
            $age = 'pending' === $status ? 86400 : 20 * 86400;
            $locale = $locales[($n - 1) % 7];
            $rows['subscriber'][] = $entry('subscriber', (string) $n, ['address' => $address('subscriber', $n), 'locale' => $locale, 'status' => $status, 'textVersion' => $ctx->name], [], $age);
            $rows['consent'][] = $entry('consent', (string) $n, $format->consent($status) + ['locale' => $locale, 'textVersion' => $ctx->name], ['subscriber' => $ctx->uuid('subscriber', (string) $n)], $age);
        }

        foreach ([300, 240, 60, 60] as $index => $members) {
            $key = (string) ($index + 1);
            $rows['list'][] = $entry('list', $key, ['visibility' => 'private', 'listKey' => $ctx->name . '-list-' . $key]);

            for ($n = 1; $n <= $members; ++$n) {
                $subscriber = 3 === $index ? $n + 60 : $n;
                $rows['membership'][] = $entry('membership', $key . ':' . $subscriber, [], ['list' => $ctx->uuid('list', $key), 'subscriber' => $ctx->uuid('subscriber', (string) $subscriber)]);
            }

            if ($index < 3) {
                $rows['segment'][] = $entry('segment', $key, ['source' => 'demo'], ['list' => $ctx->uuid('list', $key)]);
            }
        }

        foreach (self::OUTCOMES as $index => $counts) {
            $key = (string) ($index + 1);
            $age = (7 - 2 * $index) * 86400;
            $campaign = $entry('campaign', $key, ['status' => 'sent'], ['list' => $ctx->uuid('list', '1')], $age);
            $rows['campaign'][] = $campaign;
            $n = 0;

            foreach ($counts as $outcome => $count) {
                for ($i = 0; $i < $count; ++$i) {
                    ++$n;
                    $recipient = $entry('recipient', $key . ':' . $n, [], ['campaign' => $campaign['id'], 'subscriber' => $ctx->uuid('subscriber', (string) $n)], $age);
                    $ref = $format->reference($campaign['id'], $recipient['id']);
                    $recipient['data']['ref'] = $ref;
                    $rows['recipient'][] = $recipient;
                    $mail('campaign:' . $key . ':' . $n, ModuleRegistry::NEWSLETTER, $ref, $address('subscriber', $n), ['accepted', 'failed', 'bounced', 'delayed'][$outcome], $age, ['recipient' => $recipient['id']]);
                }
            }
        }

        return $rows;
    }

    public static function prepare(SetContext $ctx, array $rows, \Closure $labels, \Closure $metadata, bool $writing): array
    {
        if (SetContext::ADMISSION === $ctx->phase) {
            return [ModuleRegistry::NEWSLETTER => new SetAdmission()];
        }

        if (SetContext::QA_ACTIVITY === $ctx->phase) {
            return [$ctx->name . ':activity:' . ModuleRegistry::NEWSLETTER => new SetQaActivity($rows, $labels, $metadata)];
        }
        $parts = [];

        foreach ($rows['campaign'] as $index => $row) {
            $recipients = array_values(array_filter($rows['recipient'], static fn (array $entry): bool => $entry['links']['campaign'] === $row['id']));
            $parts[$row['key']] = new SetQaCampaign($row, $recipients, $metadata('campaign', $index + 1));
        }

        // Historical writes run newest first, keeping the oldest bounces outside the safety window.
        return $writing ? array_reverse($parts, true) : $parts;
    }

    public static function accepts(SetData $data, string $phase): bool
    {
        return match ($phase) {
            SetContext::ADMISSION                                                                => $data instanceof SetAdmission,
            SetContext::QA_ACTIVITY                                                              => $data instanceof SetQaActivity,
            SetContext::QA_HISTORY                                                               => $data instanceof SetQaCampaign,
            SetContext::INITIAL, SetContext::ACTIVITY, SetContext::INVENTORY, SetContext::REMOVE => $data instanceof SetActivity,
            default                                                                              => false,
        };
    }

    public function key(): string
    {
        return ModuleRegistry::NEWSLETTER;
    }

    public function order(): int
    {
        return 100;
    }

    public function validate(SetData $section, SetContext $ctx): void
    {
        if ($section instanceof SetQaActivity || $section instanceof SetQaCampaign) {
            new QaHistory($this->entities)->validate($section, $ctx);

            return;
        }

        if ($section instanceof SetAdmission) {
            foreach ([...self::TYPES, NewsletterHold::class, NewsletterErasure::class] as $class) {
                ($ctx->count ?? throw new \LogicException('Missing count collector.'))($this->entities->getClassMetadata($class)->getTableName(), $this->entities->getRepository($class)->count([]));
            }

            return;
        }

        if (!$section instanceof SetActivity) {
            throw new \LogicException('Expected demo activity.');
        }

        if (SetContext::INITIAL === $ctx->phase) {
            return;
        }

        if (SetContext::INVENTORY === $ctx->phase) {
            $this->records($section, $ctx);

            return;
        }
        $keys = [];

        foreach ($this->records($section, $ctx) as $record) {
            if ($record instanceof Subscriber) {
                $message = 'Set activity has a conflicting email; nothing was changed.';
                $stored = new DoctrineSubscribers($this->entities)->byEmail($record->email);
                $value = $record->email;
            } elseif ($record instanceof NewsletterList) {
                $message = 'Set activity has a conflicting key; nothing was changed.';
                $stored = $this->entities->getRepository(NewsletterList::class)->findOneBy(['key' => $record->key()]);
                $value = $record->key();

                if (strlen($value) > 40) {
                    throw new \RuntimeException('A generated set activity list key exceeds its limit; nothing was changed.');
                }
            } else {
                continue;
            }
            $key = $record::class . ':' . $value;

            if ((($stored instanceof Subscriber || $stored instanceof NewsletterList) && $stored->id !== $record->id)
                || (isset($keys[$key]) && $keys[$key] !== $record->id)) {
                throw new \RuntimeException($message);
            }
            $keys[$key] = $record->id;
        }
    }

    public function load(SetData $section, SetContext $ctx): void
    {
        if ($section instanceof SetQaActivity || $section instanceof SetQaCampaign) {
            new QaHistory($this->entities)->load($section, $ctx);

            return;
        }

        if (!$section instanceof SetActivity) {
            throw new \LogicException('Expected demo activity.');
        }

        if (SetContext::INITIAL === $ctx->phase) {
            $this->lists($section, $ctx);

            return;
        }
        $records = $this->records($section, $ctx, $ctx->replace);

        if ($ctx->replace) {
            $this->remove($records);
        }

        foreach ($records as $record) {
            if (null === $this->entities->find($record::class, $record->id)) {
                $this->entities->persist($record);
            }
        }
    }

    public function prune(SetData $section, SetContext $ctx): void
    {
        if (!$section instanceof SetActivity) {
            throw new \LogicException('Expected demo activity.');
        }

        if (SetContext::REMOVE === $ctx->phase) {
            $this->remove($this->records($section, $ctx));

            return;
        }

        foreach (array_reverse(self::TYPES, true) as $kind => $class) {
            foreach ($ctx->obsolete[$kind] ?? [] as $id) {
                $stored = $this->entities->find($class, $id);

                if (null !== $stored) {
                    $this->entities->remove($stored);
                }
            }
        }
    }

    /** @param list<Record> $records */
    private function remove(array $records): void
    {
        foreach (array_reverse($records) as $record) {
            // Removing and re-adding a demo membership gives it an operator-generated ID.
            $stored = $record instanceof ListMembership
                ? $this->entities->getRepository(ListMembership::class)->findOneBy(['listId' => $record->listId, 'subscriberId' => $record->subscriberId])
                : $this->entities->find($record::class, $record->id);

            if (null !== $stored) {
                $this->entities->remove($stored);
            }
        }
        $this->entities->flush();
    }

    /** Replace only the unused seed. Operator and set lists survive overwrite. */
    private function lists(SetActivity $section, SetContext $ctx): void
    {
        if ([] !== $section->lists || (!$ctx->noActivity && [] !== $section->activityLists)) {
            $default = $this->entities->find(NewsletterList::class, DefaultNewsletterListSeeder::LIST_ID);

            if ($default instanceof NewsletterList && 'newsletter' === $default->key() && DefaultNewsletterListSeeder::NAMES === $default->names() && $default->isPublic()
                && 0 === $this->entities->getRepository(Subscriber::class)->count([])
                && 0 === $this->entities->getRepository(ListMembership::class)->count(['listId' => $default->id])
                && 0 === $this->entities->getRepository(Campaign::class)->count([])
                && 0 === $this->entities->getRepository(Segment::class)->count([])
            ) {
                $this->entities->remove($default);
                // Release the unique key before inserting a set list that may itself be named newsletter.
                $this->entities->flush();
            }
        }
        $at = $ctx->now;

        foreach ($section->lists as $row) {
            $id = $ctx->uuid('newsletter-list', $row['id']);

            if (null === $this->entities->find(NewsletterList::class, $id) && null === $this->entities->getRepository(NewsletterList::class)->findOneBy(['key' => $row['key']])) {
                $this->entities->persist(new NewsletterList($id, $row['key'], $row['names'], $row['public'], $at));
            }
        }
    }

    /** @return list<Record> */
    private function records(SetActivity $section, SetContext $ctx, bool $replace = false): array
    {
        $records = [];
        $at = $ctx->now->modify('-7 days');

        foreach ($section->activityLists as $row) {
            $id = $ctx->uuid('newsletter-list', $row['id']);
            $stored = $replace ? $this->entities->find(NewsletterList::class, $id) : null;
            $names = $row['names'] + ($ctx->protected ?? throw new \LogicException('Missing language filter.'))($stored?->names() ?? []);
            $records[] = new NewsletterList($id, 'demo-' . $ctx->name . '-' . $row['id'], $names, $row['public'], $at);
        }

        foreach ($section->subscribers as $row) {
            $id = $ctx->uuid('activity-subscriber', $row['id']);
            $subscriber = new Subscriber($id, $row[SetActivity::SUBSCRIBER_EMAIL], $row['locale'], 'demo', $at);

            if ('pending' !== $row['status']) {
                $subscriber->adoptConsent($at);
            }
            match ($row['status']) {
                'unsubscribed' => $subscriber->unsubscribe($at),
                'blocked'      => $subscriber->block(),
                'bounced'      => $subscriber->bounce(),
                default        => null,
            };
            $records[] = $subscriber;
            $event = new SetFormat()->consent($row['status'])['event'];
            // The append-only demo source excludes even confirmed examples from every real campaign audience.
            $records[] = new ConsentRecord($ctx->uuid('demo-consent', $row['id']), $id, ConsentRecord::PURPOSE_NEWSLETTER, $event, 'demo', $row['locale'], ConsentRecord::SOURCE_DEMO, $at, 'Fictional demonstration; no real consent or delivery.');

            foreach ($row['lists'] as $list) {
                $records[] = new ListMembership($ctx->uuid('demo-membership', $row['id'] . ':' . $list), $ctx->uuid('newsletter-list', $list), $id, $at);
            }
        }

        foreach ($section->segments as $row) {
            $records[] = new Segment($ctx->uuid('newsletter-segment', $row['id']), $row['name'], ['list' => $ctx->uuid('newsletter-list', $row['list']), 'source' => ConsentRecord::SOURCE_DEMO], $at);
        }

        foreach ($section->campaigns as $row) {
            $id = $ctx->uuid('campaign', $row['id']);
            $stored = $replace ? $this->entities->find(Campaign::class, $id) : null;
            $versions = $row['content'] + ($ctx->protected ?? throw new \LogicException('Missing language filter.'))($stored?->content() ?? []);
            $campaign = new Campaign($id, $row['name'], $versions, 'demo:' . $ctx->name, $at->modify('-7 days'));
            $records[] = $campaign;

            if ('draft' === $row['status']) {
                continue;
            }
            $campaign->markTested($at);
            $campaign->schedule('scheduled' === $row['status'] ? $ctx->now->modify('+100 years') : $at, 'sent' === $row['status'] ? \count($row['deliveries']) : 0, 'demo:' . $ctx->name, $at);

            if ('sent' !== $row['status']) {
                continue;
            }

            foreach ($row['deliveries'] as $number => $state) {
                $subscriberId = $ctx->uuid('subscriber', (string) $number);
                $subscriber = new Subscriber($subscriberId, 'demo-' . str_replace('-', '', $subscriberId) . '@example.org', 0 === $number ? 'de' : 'en', 'demo', $at);
                $subscriber->adoptConsent($at);
                $subscriber->block();
                $records[] = $subscriber;
                $records[] = new ConsentRecord($ctx->uuid('demo-consent', 'campaign:' . $number), $subscriberId, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::BLOCKED, 'demo', $subscriber->locale(), ConsentRecord::SOURCE_DEMO, $at, 'Fictional historical campaign recipient.');
                $recipientId = $ctx->uuid('campaign-recipient', $campaign->id . ':' . $subscriberId);
                $ref = CampaignRecipient::refOf($campaign->id, $recipientId);
                $records[] = new CampaignRecipient($recipientId, $campaign->id, $subscriberId, $ref, $at);
                ($ctx->delivery ?? throw new \LogicException('Missing delivery collector.'))(ModuleRegistry::NEWSLETTER, $ref, $subscriber->email, $row['content']['en']['subject'], $state, $at);
            }
            $campaign->start($at);
            $campaign->finish($at->modify('+1 hour'));
        }

        // Campaigns share their blocked historical subscribers; persist each deterministic ID only once.
        $unique = [];

        foreach ($records as $record) {
            $unique[$record::class . ':' . $record->id] = $record;
        }

        $ordered = array_fill_keys(array_keys(self::TYPES), []);

        foreach ($unique as $record) {
            $kind = array_search($record::class, self::TYPES, true);

            if (false === $kind) {
                throw new \LogicException('Unregistered activity receipt kind.');
            }
            $ordered[$kind][] = $record;
            ($ctx->receipt ?? throw new \LogicException('Missing receipt collector.'))($kind, $record->id);
        }

        return array_merge(...array_values($ordered));
    }
}
