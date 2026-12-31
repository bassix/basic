<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

/**
 * The bulk envelope of the administration: `{items: [{id, version}]}` with 1 to 100 distinct ids, answered by one
 * result per row in request order. A refused row never stops the others; an unavailable store or a spent allowance
 * does, and the rest is reported as not done.
 */
final readonly class BulkRows
{
    public const int LIMIT = 100;

    public function __construct(private StoreFailures $failures)
    {
    }

    /**
     * @param array<array-key, mixed> $body
     *
     * @return array<string, int> version by lowercase id, in request order
     *
     * @throws Rejected 422 `validation`
     */
    public static function of(array $body): array
    {
        $items = $body['items'] ?? null;

        if ([] !== array_diff(array_keys($body), ['items']) || !\is_array($items) || !array_is_list($items) || [] === $items || \count($items) > self::LIMIT) {
            throw new Rejected(Rejection::Validation);
        }
        $versions = [];

        foreach ($items as $item) {
            // A row of a JSON body is an object.
            $item = $item instanceof \stdClass ? (array) $item : $item;
            $id = \is_array($item) ? ($item['id'] ?? null) : null;
            $version = \is_array($item) ? ($item['version'] ?? null) : null;

            if (!\is_array($item) || [] !== array_diff(array_keys($item), ['id', 'version']) || !\is_string($id) || !Uuid::isValid($id)
                || isset($versions[strtolower($id)]) || !\is_int($version) || $version < 1) {
                throw new Rejected(Rejection::Validation);
            }
            $versions[strtolower($id)] = $version;
        }

        return $versions;
    }

    /**
     * @param array<string, int>                                                                        $versions the rows of `of`
     * @param \Closure(string, int): ?array{status: 'failed'|'skipped', code: string, retryAfter?: int} $change   null when the row is done
     *
     * @return list<array{id: string, status: 'ok'|'skipped'|'failed', code?: string, retryAfter?: int}>
     */
    public function run(array $versions, \Closure $change): array
    {
        $results = [];
        $busy = false;

        foreach ($versions as $id => $version) {
            if ($busy) {
                $results[] = ['id' => $id, 'status' => 'failed', 'code' => Rejection::StoreUnavailable->value];

                continue;
            }

            try {
                $results[] = ['id' => $id] + ($change($id, $version) ?? ['status' => 'ok']);
            } catch (Rejected $refusal) {
                $results[] = ['id' => $id, 'status' => 'failed', 'code' => $refusal->reason->value];
                $busy = \in_array($refusal->reason, [Rejection::StoreUnavailable, Rejection::RateLimited], true);
            } catch (AccessDeniedException) {
                $results[] = ['id' => $id, 'status' => 'failed', 'code' => 'forbidden'];
            } catch (\Exception $error) {
                if (!$error instanceof \RuntimeException && !$this->failures->recognises($error)) {
                    throw $error;
                }

                $results[] = ['id' => $id, 'status' => 'failed', 'code' => Rejection::StoreUnavailable->value];
                $busy = true;
            }
        }

        return $results;
    }
}
