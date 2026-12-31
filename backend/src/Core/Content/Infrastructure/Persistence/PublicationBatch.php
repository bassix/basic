<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** One locale and one request. Only committed publications advance the expected content versions. */
final class PublicationBatch
{
    /** @var array<string,array<string,mixed>> */
    private array $original = [];

    /** @var array<string,array<string,mixed>> */
    private array $expected = [];

    /** @var array<string,mixed> */
    private array $warnings = [];

    /** @param list<array<string,mixed>> $versions
     * @param array<string,mixed> $others */
    public function baseline(array &$versions, array &$others): void
    {
        foreach ($versions as &$row) {
            $id = (string) $row['id'];

            if (isset($this->expected[$id])) {
                if ($row !== $this->expected[$id]) {
                    throw new Rejected(Rejection::VersionConflict);
                }
                $row = $this->original[$id];

                if (isset($this->warnings[$id])) {
                    $others[$id] = $this->warnings[$id];
                }
            } else {
                $this->original[$id] = $row;

                if (isset($others[$id])) {
                    $this->warnings[$id] = $others[$id];
                }
            }
        }
        ksort($others);
    }

    /** @param list<array<string,mixed>> $versions */
    public function advance(array $versions): void
    {
        foreach ($versions as $row) {
            $this->expected[(string) $row['id']] = $row;
        }
    }
}
