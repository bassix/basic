<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** Persons whom the account log names as erased. An import of an older file has brought them back and removes them before it commits. */
final class ErasedPersons
{
    /** @var list<string> every id of the log, and the ids under which the import wrote the same person or found them */
    public private(set) array $ids;

    /** How many persons the import had brought. */
    public int $found = 0;

    /** @var list<string> e-mail addresses of the removed persons; for the other contexts, never for the output */
    public array $addresses = [];

    /**
     * The id in the log by every other id of the same person: the one that the import gave an old account, and that of a removed
     * account of the customer area. The replay asks for the id in the log only, so what names another one has to change (#2511).
     *
     * @var array<string, string>
     */
    public private(set) array $aliases;

    /** @var array<string, string> the id in the log by the id under which the import wrote the person */
    private readonly array $logged;

    /**
     * @param list<string> $logged
     * @param list<string> $staff  those of them that were erased as staff and nothing else
     */
    public function __construct(array $logged, public readonly RecordReferences $references, array $staff = [])
    {
        // A person who was staff and customer in one old account has a second id, and this import knows it. It counts only if
        // that old account was erased. After the move the two are never linked: the staff account that was erased then has the
        // old id, and a second import of the same file must not take the customer with it (R-31-03).
        $staff = array_flip($staff);
        $written = array_map(static fn (string $id): string => isset($staff[$id]) ? $id : $references->personOf($id) ?? $id, $logged);
        $this->ids = array_values(array_unique([...$logged, ...$written]));
        $this->logged = array_combine($written, $logged);
        $this->aliases = array_filter($this->logged, static fn (string $logged, string $written): bool => $logged !== $written, \ARRAY_FILTER_USE_BOTH);
    }

    /**
     * Persons who go with somebody of the log, because it names their customer. They belong to it for every other context.
     *
     * @param list<string> $ids
     */
    public function join(array $ids): void
    {
        $this->ids = array_values(array_unique([...$this->ids, ...$ids]));
    }

    /** Another id that goes with a person of the log, and that no log names. */
    public function alias(string $id, string $personId): void
    {
        $this->aliases[$id] = $this->logged[$personId] ?? $this->aliases[$personId] ?? $personId;
    }
}
