<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\ContentSet;

use App\Core\Shared\Application\SetData;
use App\Core\Shared\Application\SetJson;

/** Demo history is returned through the receipt collector.
 *
 * @phpstan-type InitialList array{id: string, key: string, names: array<string, string>, public: bool}
 * @phpstan-type ActivityList array{id: string, names: array<string, string>, public: bool}
 * @phpstan-type Person array{id: string, email: string, locale: string, status: string, lists: list<string>}
 * @phpstan-type Group array{id: string, name: string, list: string}
 * @phpstan-type Campaign array{id: string, name: string, status: string, deliveries: list<string>, content: array<string, array{subject: string, preheader: string, body: string}>}
 */
final readonly class SetActivity implements SetData
{
    public const string SUBSCRIBER_EMAIL = 'email';

    /**
     * @param list<InitialList>  $lists
     * @param list<ActivityList> $activityLists
     * @param list<Person>       $subscribers
     * @param list<Group>        $segments
     * @param list<Campaign>     $campaigns
     */
    public function __construct(
        public array $lists,
        public array $activityLists,
        public array $subscribers,
        public array $segments,
        public array $campaigns,
    ) {
    }

    /** @param list<string> $locales */
    public static function read(string $directory, string $name, string $receipt, array $locales): self
    {
        $root = SetJson::activityFile($directory);
        $data = [
            'lists'       => SetJson::activity($root, 'lists', ['names' => 'translations', 'public' => 'bool']),
            'subscribers' => SetJson::activity($root, 'subscribers', [self::SUBSCRIBER_EMAIL => 'string', 'locale' => 'string', 'status' => 'string', 'lists' => 'strings']),
            'segments'    => SetJson::activity($root, 'segments', ['name' => 'string', 'list' => 'string']),
        ];

        foreach ($data as $rows) {
            $seen = [];

            foreach ($rows as $row) {
                if (!self::key($row['id'] ?? null) || isset($seen[$row['id']])) {
                    throw new \InvalidArgumentException('Invalid or duplicate demo activity ID.');
                }
                $seen[$row['id']] = true;
            }
        }

        foreach ($data['subscribers'] as $row) {
            if (!\is_string($row[self::SUBSCRIBER_EMAIL] ?? null) || 1 !== preg_match('/^[a-z0-9][a-z0-9.+-]{0,100}@example\.(?:invalid|org)$/D', $row[self::SUBSCRIBER_EMAIL])) {
                throw new \InvalidArgumentException('Invalid activity.json: email addresses must use example.invalid or example.org.');
            }

            if (!\in_array($row['locale'] ?? null, $locales, true)) {
                throw new \InvalidArgumentException('Invalid demo activity locale.');
            }
        }

        $lists = array_column($data['lists'], 'id');

        foreach ($data['lists'] as $row) {
            if (!\is_bool($row['public'] ?? null) || !\is_array($row['names'] ?? null) || [] === $row['names'] || [] !== array_diff(array_keys($row['names']), $locales)) {
                throw new \InvalidArgumentException('Invalid demo list.');
            }

            foreach ($row['names'] as $label) {
                self::text($label, 100);
            }
        }
        $addresses = [];

        foreach ($data['subscribers'] as $row) {
            self::oneOf($row['status'] ?? null, ['pending', 'confirmed', 'unsubscribed', 'bounced', 'blocked']);

            if (isset($addresses[$row[self::SUBSCRIBER_EMAIL]]) || !\is_array($row['lists'] ?? null) || !array_is_list($row['lists']) || [] !== array_diff($row['lists'], $lists) || \count($row['lists']) !== \count(array_unique($row['lists']))) {
                throw new \InvalidArgumentException('Invalid demo subscriber or list membership.');
            }
            $addresses[$row[self::SUBSCRIBER_EMAIL]] = true;
        }

        foreach ($data['segments'] as $row) {
            self::text($row['name'] ?? null, 100);

            if (!\in_array($row['list'] ?? null, $lists, true)) {
                throw new \InvalidArgumentException('Unknown list in demo segment.');
            }
        }

        /** @var array{lists: list<ActivityList>, subscribers: list<Person>, segments: list<Group>} $validated Validated sections above. */
        $validated = $data;

        return new self(
            self::lists($directory, $name, $receipt, $validated['lists'], $locales),
            $validated['lists'],
            $validated['subscribers'],
            $validated['segments'],
            self::campaigns($directory, $locales),
        );
    }

    /**
     * lists.json and the lists of activity.json coexist as two disjoint sources: the activity lists are demo history that an overwrite
     * recreates with their memberships, the lists.json lists are operator-facing and never removed. They share one UUID and key space
     * (`newsletter-list` per set and ID, default key `demo-<set>-<id>`), so an ID or key used by both is rejected instead of silently
     * giving the list to one source.
     *
     * @param list<ActivityList> $activityLists
     * @param list<string>       $locales
     *
     * @return list<InitialList>
     */
    private static function lists(string $directory, string $name, string $receipt, array $activityLists, array $locales): array
    {
        $file = $directory . '/lists.json';
        $format = new SetFormat();

        if (!is_file($file)) {
            return [];
        }
        $data = SetJson::object(SetJson::decode((string) file_get_contents($file), 'lists.json'), 'lists.json');

        if (['lists'] !== array_keys(get_object_vars($data))) {
            throw new \InvalidArgumentException('Invalid lists.json: expected lists.');
        }
        $rows = SetJson::rows($data->lists, 'lists.json: lists', 10);
        $result = $keys = [];

        foreach ($rows as $row) {
            SetJson::fields($row, 'lists.json: lists', ['id' => 'string', 'key' => 'string', 'names' => 'translations', 'public' => 'bool']);
            $row = get_object_vars($row);

            if ([] !== array_diff(array_keys($row), ['id', 'key', 'names', 'public']) || !\is_string($row['id'] ?? null) || 1 !== preg_match('/^[a-z0-9-]{1,40}$/D', $row['id']) || isset($result[$row['id']]) || !\is_bool($row['public'] ?? null)) {
                throw new \InvalidArgumentException('Invalid newsletter list entry.');
            }
            $key = \array_key_exists('key', $row) ? $row['key'] : (str_starts_with($receipt, 'project-') ? $row['id'] : 'demo-' . $name . '-' . $row['id']);
            $names = $format->names(($row['names'] ?? null) instanceof \stdClass ? get_object_vars($row['names']) : null, $locales);

            if (!\is_string($key) || 1 !== preg_match('/^[a-z0-9][a-z0-9-]{0,39}$/D', $key) || isset($keys[$key]) || null === $names) {
                throw new \InvalidArgumentException('Invalid newsletter list key or names.');
            }

            if ([] !== array_filter($activityLists, static fn (array $list): bool => $list['id'] === $row['id'] || 'demo-' . $name . '-' . $list['id'] === $key)) {
                throw new \InvalidArgumentException('A newsletter list of lists.json collides with a list of activity.json.');
            }
            $keys[$key] = true;
            $result[$row['id']] = ['id' => $row['id'], 'key' => $key, 'names' => $names, 'public' => $row['public']];
        }

        return array_values($result);
    }

    /** @param list<string> $locales
     * @return list<Campaign> */
    private static function campaigns(string $directory, array $locales): array
    {
        $format = new SetFormat();

        $file = $directory . '/campaigns.json';
        $rows = is_file($file) ? SetJson::decode((string) file_get_contents($file), 'campaigns.json') : [];
        $result = [];

        foreach (SetJson::rows($rows, 'campaigns.json', 4) as $i => $campaign) {
            $where = 'campaigns.json[' . $i . ']';
            SetJson::fields($campaign, $where, ['id' => 'string', 'status' => 'string', 'name' => 'string', 'content' => 'object', 'deliveries' => 'strings']);

            foreach ($campaign->content ?? [] as $locale => $version) {
                $path = $where . '.content.' . $locale;
                SetJson::fields(SetJson::object($version, $path), $path, ['subject' => 'string', 'preheader' => 'string', 'body' => 'string']);
            }
            $row = SetJson::record($campaign);

            if (!\is_string($row['id'] ?? null) || 1 !== preg_match('/^[a-z0-9-]{1,80}$/D', $row['id']) || isset($result[$row['id']]) || !\in_array($row['status'] ?? null, ['draft', 'scheduled', 'sent'], true)) {
                throw new \InvalidArgumentException('Invalid demo campaign entry.');
            }
            $text = $format->campaign(['name' => $row['name'] ?? null, 'content' => $row['content'] ?? null], $locales);

            $deliveries = $row['deliveries'] ?? ['accepted', 'accepted', 'accepted'];

            if (!\is_array($deliveries) || !array_is_list($deliveries) || \count($deliveries) > 20 || [] !== array_diff($deliveries, ['accepted', 'failed', 'bounced', 'delayed'])) {
                throw new \InvalidArgumentException('Invalid demo campaign deliveries.');
            }

            /** @var Campaign $entry Validated text, ID and status above. */
            $entry = ['id' => $row['id'], 'status' => $row['status'], 'deliveries' => $deliveries] + $text;
            $result[$row['id']] = $entry;
        }

        return array_values($result);
    }

    private static function key(mixed $value): bool
    {
        return \is_string($value) && 1 === preg_match('/^[a-z0-9-]{1,60}$/D', $value);
    }

    /** @param list<string> $allowed */
    private static function oneOf(mixed $value, array $allowed): void
    {
        if (!\in_array($value, $allowed, true)) {
            throw new \InvalidArgumentException('Invalid demo activity state or mail kind.');
        }
    }

    private static function text(mixed $value, int $max): void
    {
        if (!\is_string($value) || !mb_check_encoding($value, 'UTF-8') || '' === trim($value) || mb_strlen($value) > $max || 1 === preg_match('/[\x00-\x1f\x7f]/', $value)) {
            throw new \InvalidArgumentException('Invalid demo activity text.');
        }
    }
}
