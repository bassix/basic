<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Content writes use the route lock before media locks, keeping publication and URL confirmations coherent. */
interface PageContentLifecycle
{
    /** @template T
     * @param callable(): T $work
     *
     * @return T */
    public function run(callable $work): mixed;

    /** @param array<string,array{title:string,slug:string}> $translations */
    public function placePost(string $id, array $translations, ?string $listingId, ?string $actor, callable $work, bool $delete): void;

    /** @return array<string,string> */
    public function postPaths(string $id): array;
    public function supportsPostPlacement(): bool;

    /** @return list<string> */
    public function postPageLocales(string $id): array;
    public function fence(): void;
    public function remember(string $contentId): void;
    public function isPlaced(string $contentId): bool;
    public function deleted(string $contentId): void;
}
