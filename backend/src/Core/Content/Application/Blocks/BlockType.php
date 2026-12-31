<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;

/**
 * A type of the block catalog (R-32-02, R-32-04): a name, a schema version and typed fields. The catalog is closed and
 * versioned in code. A core type has a plain name; a type of a build-out lives in the Project namespace, is tagged
 * `app.block_type` automatically (`_instanceof` in config/services.yaml) and has a name with the prefix `x-`.
 * Validation, sanitising and the public projection are driven by the fields, so a type states no markup and no styling.
 * Each type is paired with one design-system component of the same name in the frontend (`provideBlockComponents`).
 */
interface BlockType
{
    public function name(): string;

    /** The schema version; raise it when a field changes and handle the old one in upgrade(). */
    public function version(): int;

    /** @return list<BlockField> */
    public function fields(): array;

    /** Brings fields stored under an older schema version to the current one; reading does it in memory, writing stores the current version (R-32-05).
     * @param array{shared: array<string, mixed>, translations: array<string, array<string, mixed>>} $data
     *
     * @return array{shared: array<string, mixed>, translations: array<string, array<string, mixed>>} */
    public function upgrade(int $fromVersion, array $data): array;
}
