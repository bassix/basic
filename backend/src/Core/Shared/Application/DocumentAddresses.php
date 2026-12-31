<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface DocumentAddresses
{
    /** A new editorial link may precede release. This check grants no public access. */
    public function readyDocument(string $id): bool;

    /** The current public address of every released, ready document among the ids (#2598): what a link by id in a text
     * or a newsletter points at. An id that is unknown, trashed, withdrawn or an image is left out.
     *
     * @param list<string> $ids
     *
     * @return array<string, string> address by lower case id */
    public function publicDocuments(array $ids): array;
}
