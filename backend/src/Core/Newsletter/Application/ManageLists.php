<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Segment;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * The lists and segments of the Lists tab (R-30-20, R-30-21), `newsletter.subscribers.write`. A list has a key, a name per
 * language and is public or private; a segment is a name and saved criteria (list, language, signed-up-between, source),
 * checked here and never behavioural. Deleting a list takes its memberships with it and refuses (409 `in_use`) while a
 * draft or scheduled campaign still targets it, so a scheduled count never changes under the administrator.
 */
final readonly class ManageLists
{
    public const int NAME_MAX = 80;

    public function __construct(
        private NewsletterLists $lists,
        private Segments $segments,
        private Campaigns $campaigns,
        private SubscriberDirectory $directory,
        private Transaction $transaction,
        private SiteBrandReader $brand,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @return array{lists: list<array<string, mixed>>, segments: list<array<string, mixed>>} what the Lists tab shows: counts of members and of the confirmed ones, never an address */
    public function overview(): array
    {
        $counts = $this->lists->counts();
        $default = ['members' => 0, 'confirmed' => 0];

        return [
            'lists'    => array_map(fn (NewsletterList $list): array => $this->listView($list) + ($counts[$list->id] ?? $default), $this->lists->all()),
            'segments' => array_map(fn (Segment $segment): array => $this->segmentView($segment) + ['confirmed' => $this->confirmedCount($segment->criteria()), 'criteria' => $segment->criteria()], $this->segments->all()),
        ];
    }

    /**
     * @param array<array-key, mixed> $input `{key, names: {<locale>: <name>}, public}`
     *
     * @return array<string, mixed>
     */
    public function saveList(?string $id, array $input, string $actor): array
    {
        if ([] !== array_diff(array_keys($input), ['key', 'names', 'public'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $violations = [];
        $key = $input['key'] ?? null;

        if (!\is_string($key) || 1 !== preg_match('/^[a-z0-9][a-z0-9-]{0,39}$/D', $key)) {
            $violations[] = ['field' => 'key', 'code' => 'invalid'];
        }

        $incoming = $input['names'] ?? null;

        if ($incoming instanceof \stdClass) {
            $incoming = array_map(static fn (mixed $name): mixed => $name instanceof \stdClass ? (array) $name : $name, (array) $incoming);
        }

        if (!\is_array($incoming) || [] === $incoming || !array_all($incoming, static fn ($value, $locale): bool => \is_string($locale) && (null === $value || [] === $value || \is_string($value)))) {
            $violations[] = ['field' => 'names', 'code' => 'invalid'];
        }

        if (!\is_bool($input['public'] ?? false)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }
        \assert(\is_string($key) && \is_array($incoming));

        return $this->transaction->runWriting(function () use ($id, $key, $input, $actor, $incoming): array {
            $list = null === $id ? null : ($this->lists->byIdForWriting($id) ?? throw new Rejected(Rejection::InvalidRequest));
            $locales = ($this->brand)()->locales ?? [];
            $stored = $list?->names() ?? [];
            $values = new LocalizedValues(new SiteLanguages($locales));
            $names = self::names($values->map($stored, $incoming, 'names'), [...$locales, ...array_keys($stored)]);

            if (null === $names) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'names', 'code' => 'invalid']]);
            }
            $same = $this->lists->byKey($key);

            if ($same instanceof NewsletterList && $same->id !== $list?->id) {
                throw new Rejected(Rejection::NameConflict, violations: [['field' => 'key', 'code' => 'taken']]);
            }
            $public = (bool) ($input['public'] ?? false);

            if ($list instanceof NewsletterList) {
                $list->change($key, $names, $public);
            } else {
                $list = new NewsletterList(Uuid::v7()->toRfc4122(), $key, $names, $public, $this->clock->now());
            }
            $this->lists->save($list);
            $this->securityLogger->info('Newsletter list saved.', ['event' => 'newsletter_list_saved', 'actor' => $actor, 'list' => $list->id]);

            return $this->listView($list) + ['members' => 0, 'confirmed' => 0];
        });
    }

    public function deleteList(string $id, string $actor): void
    {
        $this->transaction->runWriting(function () use ($id, $actor): void {
            $list = $this->lists->byIdForWriting($id);

            if (!$list instanceof NewsletterList) {
                return;
            }

            if ($this->campaigns->targetsList($id)) {
                throw new Rejected(Rejection::InUse, violations: [['field' => 'id', 'code' => 'targeted_by_campaign']]);
            }
            $this->lists->remove($list);
            $this->securityLogger->info('Newsletter list deleted.', ['event' => 'newsletter_list_deleted', 'actor' => $actor, 'list' => $id]);
        });
    }

    /**
     * @param array<array-key, mixed> $input `{name, criteria: {list?, locale?, source?, from?, to?}}`
     *
     * @return array<string, mixed>
     */
    public function saveSegment(?string $id, array $input, string $actor): array
    {
        if ([] !== array_diff(array_keys($input), ['name', 'criteria'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $name = $input['name'] ?? null;
        $violations = [];

        if (!\is_string($name) || '' === trim($name) || !ComposedText::fits($name, CampaignContent::NAME_MAX) || 1 === preg_match('/[\x00-\x1F\x7F]/', $name)) {
            $violations[] = ['field' => 'name', 'code' => 'invalid'];
        }
        $criteria = $this->criteria($input['criteria'] ?? [], $violations);

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }
        \assert(\is_string($name));

        return $this->transaction->runWriting(function () use ($id, $name, $criteria, $actor): array {
            $segment = null === $id ? null : ($this->segments->byId($id) ?? throw new Rejected(Rejection::InvalidRequest));

            if ($segment instanceof Segment) {
                $segment->change(trim($name), $criteria);
            } else {
                $segment = new Segment(Uuid::v7()->toRfc4122(), trim($name), $criteria, $this->clock->now());
            }
            $this->segments->save($segment);
            $this->securityLogger->info('Newsletter segment saved.', ['event' => 'newsletter_segment_saved', 'actor' => $actor, 'segment' => $segment->id]);

            return $this->segmentView($segment) + ['confirmed' => $this->confirmedCount($criteria), 'criteria' => $criteria];
        });
    }

    public function deleteSegment(string $id, string $actor): void
    {
        $segment = $this->segments->byId($id);

        if ($segment instanceof Segment) {
            // A campaign holds a copy of the criteria, so deleting the saved filter changes nothing for it.
            $this->segments->remove($segment);
            $this->securityLogger->info('Newsletter segment deleted.', ['event' => 'newsletter_segment_deleted', 'actor' => $actor, 'segment' => $id]);
        }
    }

    /**
     * The criteria of a segment: a known list, a site language, a source, two real days. Nothing else can be saved, so no behaviour (opens, clicks) ever becomes a filter.
     *
     * @param list<array<string, string>> $violations
     *
     * @return array<string, string>
     */
    public function criteria(mixed $input, array &$violations = []): array
    {
        $input = $input instanceof \stdClass ? (array) $input : $input;

        if (!\is_array($input) || [] !== array_diff(array_keys($input), ['list', 'locale', 'source', 'from', 'to'])) {
            $violations[] = ['field' => 'criteria', 'code' => 'invalid'];

            return [];
        }
        $criteria = [];

        foreach ($input as $field => $value) {
            $ok = \is_string($value) && match ($field) {
                'list'   => $this->lists->byId($value) instanceof NewsletterList,
                'locale' => \in_array($value, ($this->brand)()->locales ?? [], true),
                'source' => 1 === preg_match('/^[a-z]{1,12}$/D', $value),
                default  => false !== ($day = \DateTimeImmutable::createFromFormat('!Y-m-d', $value, new \DateTimeZone('UTC'))) && $day->format('Y-m-d') === $value,
            };

            if ($ok) {
                $criteria[(string) $field] = (string) $value;
            } else {
                $violations[] = ['field' => 'criteria.' . $field, 'code' => 'invalid'];
            }
        }

        if (isset($criteria['from'], $criteria['to']) && $criteria['from'] > $criteria['to']) {
            $violations[] = ['field' => 'criteria.from', 'code' => 'invalid'];
        }

        return $criteria;
    }

    /**
     * @param list<string> $locales
     *
     * @return array<string, string>|null
     */
    public static function names(mixed $names, array $locales): ?array
    {
        if (!\is_array($names) || [] === $names) {
            return null;
        }
        $clean = [];

        foreach ($names as $locale => $name) {
            if (!\is_string($locale) || !\in_array($locale, $locales, true) || !\is_string($name) || '' === trim($name) || !ComposedText::fits($name, self::NAME_MAX) || 1 === preg_match('/[\x00-\x1F\x7F]/', $name)) {
                return null;
            }
            $clean[$locale] = trim($name);
        }

        return $clean;
    }

    /** @param array<string, string> $criteria */
    private function confirmedCount(array $criteria): int
    {
        $day = static fn (string $value): \DateTimeImmutable => new \DateTimeImmutable($value . ' 00:00:00', new \DateTimeZone('UTC'));

        return $this->directory->count(new SubscriberFilter(
            status: SubscriberStatus::Confirmed->value,
            locale: $criteria['locale'] ?? null,
            source: $criteria['source'] ?? null,
            from: isset($criteria['from']) ? $day($criteria['from']) : null,
            to: isset($criteria['to']) ? $day($criteria['to'])->modify('+1 day') : null,
            list: $criteria['list'] ?? null,
        ));
    }

    /** @return array<string, mixed> */
    private function listView(NewsletterList $list): array
    {
        return ['id' => $list->id, 'key' => $list->key(), 'names' => $list->names(), 'public' => $list->isPublic(), 'createdAt' => $list->createdAt->format(\DATE_ATOM)];
    }

    /** @return array<string, mixed> */
    private function segmentView(Segment $segment): array
    {
        return ['id' => $segment->id, 'name' => $segment->name(), 'createdAt' => $segment->createdAt->format(\DATE_ATOM)];
    }
}
