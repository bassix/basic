<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

/**
 * One request per action (release, move, trash, restore, delete, name) over at most {@see self::LIMIT} files (#970).
 *
 * The envelope (shape, UUIDs, duplicates, batch size) is validated before the first lookup and refused as a whole.
 * Every file then runs through the same single-file operation as the detail view: a refusal of one file (stale version,
 * missing alt text, in use, not found) becomes a per-file result and never aborts the others. A file that is already in
 * the requested state is reported as "unchanged", so repeating a request after a partial success is safe.
 *
 * @phpstan-type BulkResult array{id: string, status: 'ok'|'unchanged'|'failed', code?: string, item?: array<string, mixed>, previousFolderId?: string|null}
 */
final readonly class MediaBulkActions
{
    public const int LIMIT = 200;

    public function __construct(private MediaAdmin $admin, private MediaRelease $release)
    {
    }

    /**
     * @param array<string, mixed>   $body    decoded JSON object: items [{id, version}] and, for a move, folderId; for
     *                                        the action `name` every item also carries the name the editor was shown,
     *                                        and for `release` it may
     * @param \Closure(string): bool $allowed per-file authorization, asked before the file is touched
     *
     * @return array{results: list<BulkResult>, summary: array{ok: int, unchanged: int, failed: int}}
     */
    public function run(string $action, array $body, string $actor, \Closure $allowed): array
    {
        $allowedKeys = 'move' === $action ? ['items', 'folderId'] : ['items'];

        if (!in_array($action, ['release', 'move', 'delete', 'trash', 'restore', 'name'], true) || [] !== array_diff(array_keys($body), $allowedKeys) || ('move' === $action && !array_key_exists('folderId', $body))) {
            throw new Rejected(Rejection::Validation);
        }
        $folderId = $body['folderId'] ?? null;

        if (null !== $folderId && (!is_string($folderId) || !Uuid::isValid($folderId))) {
            throw new Rejected(Rejection::Validation);
        }
        $items = $body['items'] ?? null;

        if (!is_array($items) || !array_is_list($items) || count($items) < 1 || count($items) > self::LIMIT) {
            throw new Rejected(Rejection::Validation);
        }
        $versions = [];
        $names = [];
        $keys = \in_array($action, ['name', 'release'], true) ? ['id', 'version', 'name'] : ['id', 'version'];

        foreach ($items as $item) {
            $id = $item instanceof \stdClass ? ($item->id ?? null) : null;
            $version = $item instanceof \stdClass ? ($item->version ?? null) : null;
            $name = $item instanceof \stdClass ? ($item->name ?? null) : null;

            if (!$item instanceof \stdClass || [] !== array_diff(array_keys(get_object_vars($item)), $keys) || !is_string($id) || !Uuid::isValid($id) || !is_int($version) || $version < 1 || isset($versions[strtolower($id)]) || ('name' === $action && !is_string($name)) || (null !== $name && !is_string($name))) {
                throw new Rejected(Rejection::Validation);
            }
            $versions[strtolower($id)] = $version;
            $names[strtolower($id)] = $name;
        }
        $results = [];

        $busy = false;

        foreach ($versions as $id => $version) {
            // A busy store closes the failed unit of work: the remaining files are reported as not attempted.
            $results[] = $busy ? ['id' => $id, 'status' => 'failed', 'code' => 'store_unavailable'] : ($allowed($id) ? $this->one($action, $id, $version, $folderId, $actor, $names[$id]) : ['id' => $id, 'status' => 'failed', 'code' => 'forbidden']);
            $busy = $busy || 'store_unavailable' === (array_last($results)['code'] ?? null);
        }
        $count = static fn (string $status): int => count(array_filter($results, static fn (array $row): bool => $status === $row['status']));

        return ['results' => $results, 'summary' => ['ok' => $count('ok'), 'unchanged' => $count('unchanged'), 'failed' => $count('failed')]];
    }

    /** @return BulkResult */
    private function one(string $action, string $id, int $version, ?string $folderId, string $actor, mixed $name): array
    {
        try {
            $current = $this->admin->read($id, '', 1, 1, false);
        } catch (Rejected $rejected) {
            return ['id' => $id, 'status' => 'failed', 'code' => $rejected->reason->value];
        } catch (NotFoundHttpException) {
            // A file that is already gone satisfies a delete; for the other actions it is a refusal.
            return 'delete' === $action ? ['id' => $id, 'status' => 'unchanged', 'code' => 'gone'] : ['id' => $id, 'status' => 'failed', 'code' => 'not_found'];
        }

        try {
            return match ($action) {
                'release'          => $this->releaseOne($id, $version, $current, $actor, \is_string($name) ? $name : null),
                'move'             => $this->moveOne($id, $version, $folderId, $current),
                'name'             => $this->nameOne($id, $version, \is_string($name) ? $name : '', $current),
                'trash', 'restore' => $this->lifecycleOne($action, $id, $version, $current, $actor),
                default            => $this->deleteOne($id, $version),
            };
        } catch (Rejected $rejected) {
            // A refused name says why (`name_invalid`, `name_contact_data`); every other refused value is `invalid`.
            $field = $rejected->violations[0] ?? null;
            $code = 'publicName' === ($field['field'] ?? null) ? 'name_' . $field['code'] : 'invalid';

            return ['id' => $id, 'status' => 'failed', 'code' => Rejection::Validation === $rejected->reason ? $code : $rejected->reason->value];
        } catch (NotFoundHttpException) {
            return ['id' => $id, 'status' => 'failed', 'code' => 'move' === $action ? 'folder_not_found' : 'not_found'];
        }
    }

    /**
     * @param array<string, mixed> $current
     *
     * @return BulkResult
     */
    private function releaseOne(string $id, int $version, array $current, string $actor, ?string $name): array
    {
        if ('public' === $current['releaseState'] && true === $current['releaseCurrent']) {
            return ['id' => $id, 'status' => 'unchanged', 'item' => $current];
        }

        if (null !== ($code = MediaReleaseRules::refusal($current))) {
            return ['id' => $id, 'status' => 'failed', 'code' => $code];
        }

        // The name is the one the sender was shown; without it the file goes public under its plain address (#2596).
        return ['id' => $id, 'status' => 'ok', 'item' => $this->release->change($id, ['version' => $version, 'released' => true] + (null === $name ? [] : ['publicName' => $name]), $actor)];
    }

    /**
     * @param array<string, mixed> $current
     *
     * @return BulkResult
     */
    private function moveOne(string $id, int $version, ?string $folderId, array $current): array
    {
        if (true === ($current['trashed'] ?? false)) {
            throw new Rejected(Rejection::StateConflict);
        }
        $previous = $current['folderId'] ?? null;

        if ($previous === $folderId) {
            return ['id' => $id, 'status' => 'unchanged', 'item' => $current, 'previousFolderId' => $previous];
        }
        $item = $this->admin->change($id, ['version' => $version, 'folderId' => $folderId]);

        return ['id' => $id, 'status' => 'ok', 'item' => $item ?? $current, 'previousFolderId' => $previous];
    }

    /**
     * Gives a file that has no name the one the editor was shown (#2596), also a file that is public already: that is
     * how the files from before the upgrade get their names in one go. A file that has a name keeps it, so repeating
     * the request is safe and no chosen name is overwritten.
     *
     * @param array<string, mixed> $current
     *
     * @return BulkResult
     */
    private function nameOne(string $id, int $version, string $name, array $current): array
    {
        if (true === ($current['trashed'] ?? false)) {
            throw new Rejected(Rejection::StateConflict);
        }

        if (null !== ($current['publicName'] ?? null)) {
            return ['id' => $id, 'status' => 'unchanged', 'item' => $current];
        }
        $item = $this->admin->change($id, ['version' => $version, 'publicName' => $name]);

        return ['id' => $id, 'status' => 'ok', 'item' => $item ?? $current];
    }

    /** @param array<string, mixed> $current
     * @return BulkResult */
    private function lifecycleOne(string $action, string $id, int $version, array $current, string $actor): array
    {
        $unchanged = ($current['trashed'] ?? false) === ('trash' === $action);
        $item = $this->admin->change($id, null, $version, action: $action, actor: $actor);

        return ['id' => $id, 'status' => $unchanged ? 'unchanged' : 'ok', 'item' => $item ?? $current];
    }

    /** @return BulkResult */
    private function deleteOne(string $id, int $version): array
    {
        // Without confirmation a file that is still used stays: the result reports in_use and nothing is removed.
        $this->admin->change($id, null, $version);

        return ['id' => $id, 'status' => 'ok'];
    }
}
