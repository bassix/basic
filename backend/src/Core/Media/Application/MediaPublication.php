<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** Media's publication contract. Mutations require the caller's MediaWriteLock and writing transaction. */
interface MediaPublication
{
    public function readyImage(string $id): bool;

    /** Read-only, with metadata only when media.read is granted for this file.
     * @return array{version: ?int, state: string, asset: ?array<string, mixed>} */
    public function inspect(string $id): array;

    /** One scalar inventory query, independent of ORM identity-map state.
     * @param list<string> $ids
     *
     * @return array<string, array{version: ?int, state: string, asset: ?array<string, mixed>}> */
    public function inspectMany(array $ids): array;

    /** Validate the entire batch before mutation. Refusals are values, never nested transaction exceptions.
     * null versions are reserved for the scheduler's then-current versions.
     *
     * A medium without a name takes the one of `$names`, which is the name the person who published or scheduled was
     * shown (#2596). Nothing is derived here: without such a name, or with one that is no name any more, the medium is
     * public under its plain address. A name the medium has stays.
     *
     * @param array<string, ?int>           $versions
     * @param array<string, string>         $names     by media id, lower case
     * @param (\Closure(string): void)|null $onRelease called for each actual write inside the transaction
     *
     * @return list<array<string, string>> */
    public function release(array $versions, string $actor, bool $validateOnly = false, bool $scheduled = false, array $names = [], ?\Closure $onRelease = null): array;

    /**
     * The names a publication request carries for the media it releases: `releaseMedia` is a list of `{id, version}`,
     * and an entry may add `name`, the name the person who publishes or schedules was shown. By media id in lower
     * case; null when one of them is no name. The caller has checked the list and its ids.
     *
     * @return array<string, string>|null
     */
    public function requestedNames(mixed $items): ?array;

    /**
     * What a stored plan holds for these media, read with no trust in it: only names that are still names. A plan
     * from before names existed has none.
     *
     * @param list<string> $ids
     *
     * @return array<string, string>
     */
    public function plannedNames(mixed $names, array $ids): array;
}
