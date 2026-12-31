<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** Public positive-list projection; missing, deleted or unfinished media resolves to null. */
interface MediaReferences extends \App\Core\Shared\Application\DocumentAddresses
{
    /** @param list<string> $ids
     * @return array<string, array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}> */
    public function publicImages(array $ids, string $locale): array;

    /** @return array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}|null */
    public function publicImage(?string $id, string $locale): ?array;

    /** The released, ready image that carries the key; null for an unknown key or one that is not public.
     *
     * @return array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}|null */
    public function publicImageByKey(string $key, string $locale): ?array;

    /** The released, ready document that carries the key; null for an unknown key or one that is not public. The title is
     * the one of the language, else the first stored one.
     *
     * @return array{url: string, title: string, mime: string, bytes: int}|null */
    public function publicDocumentByKey(string $key, string $locale): ?array;

    /**
     * A fingerprint of everything {@see publicImages()} and {@see publicDocuments()} read about these media. Whoever
     * keeps a rendered address asks again with one query and renders anew when the value changed.
     *
     * @param list<string> $ids
     */
    public function publicState(array $ids): string;
}
