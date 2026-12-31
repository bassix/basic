<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Domain\TreeRoot;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

/** Fixed consumer boundary; input cannot choose an owner, purpose or technical identity. */
final readonly class RootCatalog
{
    public function __construct(private TreeRootStore $store, private Trees $trees, private string $consumer, private string $purpose, private string $reserved, private string $prefix, private LocalizedValues $localized)
    {
    }

    /** @return list<TreeRoot> */
    public function roots(): array
    {
        $roots = $this->store->roots($this->consumer);

        foreach ($roots as $root) {
            if ($this->purpose !== $root->purpose) {
                throw new Rejected(Rejection::StoreUnavailable);
            }
        }

        return $roots;
    }

    public function require(string $key): TreeRoot
    {
        if (1 !== preg_match('/^[a-z][a-z0-9:._-]{0,63}$/D', $key)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $root = $this->store->find($key);

        if (!$root instanceof TreeRoot || $this->consumer !== $root->consumer || $this->purpose !== $root->purpose) {
            throw new NotFoundHttpException();
        }

        return $root;
    }

    /** @return array{revision: int, items: list<array{key: string, labels: array<string, string>, purpose: string, sortOrder: int, reserved: bool}>} */
    public function catalog(): array
    {
        return ['revision' => $this->store->revision($this->consumer), 'items' => array_map(fn (TreeRoot $root): array => ['key' => $root->id, 'labels' => $root->labels, 'purpose' => $root->purpose, 'sortOrder' => $root->sortOrder, 'reserved' => $this->reserved === $root->id], $this->roots())];
    }

    /** @param array<array-key, mixed> $body */
    public function save(?string $key, array $body): void
    {
        $this->members($body, ['revision', 'labels']);
        $revision = $this->expected($body);
        $labels = $body['labels'] ?? null;

        if (!\is_array($labels)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $create = null === $key;
        $key ??= $this->prefix . Uuid::v7()->toRfc4122();

        try {
            if ($create && \in_array($key, $this->trees->keys(), true)) {
                throw new Rejected(Rejection::VersionConflict);
            }
            $this->store->run($this->consumer, $revision, $create ? $key : null, function () use ($labels, $key, $create): void {
                $previous = null;

                if ($create) {
                    // Trees::run has reserved this fresh key; an existing descriptor is never replaced.
                    if ($this->store->find($key) instanceof TreeRoot || 0 !== $this->store->treeRevision($key)) {
                        throw new Rejected(Rejection::VersionConflict);
                    }
                    $order = \count($this->roots());
                } else {
                    $previous = $this->require($key);
                    $order = $previous->sortOrder;
                }
                $names = $this->localized->map($previous->labels ?? [], $labels, 'labels');
                $this->store->save(new TreeRoot($key, $this->consumer, $this->purpose, $names, $order));
            });

        } catch (\InvalidArgumentException $error) {
            throw new Rejected(Rejection::Validation, previous: $error, violations: [['field' => 'labels', 'code' => 'invalid']]);
        }
    }

    /** @param array<array-key, mixed> $body */
    public function reorder(array $body): void
    {
        $this->members($body, ['revision', 'keys']);
        $revision = $this->expected($body);
        $keys = $body['keys'] ?? null;

        if (!\is_array($keys) || !array_is_list($keys) || \count($keys) > 32768 || \count(array_filter($keys, is_string(...))) !== \count($keys)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        $this->store->run($this->consumer, $revision, null, function () use ($keys): void {
            $roots = [];

            foreach ($this->roots() as $root) {
                $roots[$root->id] = $root;
            }
            $expected = array_keys($roots);
            $actual = $keys;
            sort($actual);
            sort($expected);

            if ($actual !== $expected) {
                throw new Rejected(Rejection::InvalidRequest);
            }

            foreach ($keys as $order => $key) {
                $root = $roots[$key];
                $this->store->save(new TreeRoot($key, $this->consumer, $this->purpose, $root->labels, $order));
            }
        });

    }

    /** Called only by the confirmed content-removal transaction. */
    public function removeDescriptor(string $key): void
    {
        if ($this->reserved === $key) {
            throw new \LogicException('The bound default descriptor is permanent.');
        }
        $this->require($key);
        $this->store->remove($key);

        foreach ($this->roots() as $order => $root) {
            $this->store->save(new TreeRoot($root->id, $root->consumer, $root->purpose, $root->labels, $order));
        }
    }

    /** @param array<array-key, mixed> $body */
    public function expected(array $body): int
    {
        $revision = $body['revision'] ?? null;

        if (!\is_int($revision) || $revision < 0) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $revision;
    }

    /** @param array<array-key, mixed> $body
     * @param list<string> $allowed */
    private function members(array $body, array $allowed): void
    {
        if ([] !== array_diff(array_keys($body), $allowed)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
    }
}
