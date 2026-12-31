<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** The loader supplies planned references at validation and resolved IDs during writes. */
final readonly class SetContext
{
    /** Prepare initial records before activity is written. */
    public const string INITIAL = 'initial';

    /** Validate, persist or prune historical records. */
    public const string ACTIVITY = 'activity';

    /** Collect planned receipt identities without checking existing records. */
    public const string INVENTORY = 'inventory';

    /** Delete only records owned by this set. */
    public const string REMOVE = 'remove';

    /** Count stored records for the QA backup decision. */
    public const string ADMISSION = 'admission';

    /** Check or write the QA activity checkpoint. */
    public const string QA_ACTIVITY = 'qa-activity';

    /** Check or write a historical QA checkpoint. */
    public const string QA_HISTORY = 'qa-history';

    /**
     * @param self::*                                                                                    $phase
     * @param list<string>                                                                               $removedPages previously owned page IDs missing from the new manifest
     * @param \Closure(string, string): string                                                           $lookup
     * @param array<string, string>                                                                      $media
     * @param array<string, string>                                                                      $pages
     * @param array<int, list<string>>                                                                   $obsolete
     * @param (\Closure(array<string, mixed>): array<string, mixed>)|null                                $protected
     * @param (\Closure(int, string): void)|null                                                         $receipt
     * @param (\Closure(string, string, string, string, string, \DateTimeImmutable, string=): void)|null $delivery     occasion, record, address, subject, state, time and the role of the recipient
     * @param (\Closure(string, int): void)|null                                                         $count
     * @param (\Closure(string, string, string, string): void)|null                                      $mail
     * @param (\Closure(string): void)|null                                                              $selection
     * @param (\Closure(int): list<string>)|null                                                         $owned        the ids of one receipt kind that earlier loads of this set left
     */
    public function __construct(
        public string $name,
        public string $phase,
        public \DateTimeImmutable $now,
        private \Closure $lookup,
        private array $media = [],
        private array $pages = [],
        public bool $replace = false,
        public array $obsolete = [],
        public ?\Closure $protected = null,
        public ?\Closure $receipt = null,
        public ?\Closure $delivery = null,
        public ?\Closure $count = null,
        public ?\Closure $mail = null,
        public ?\Closure $selection = null,
        public ?\Closure $owned = null,
        public bool $noActivity = false,
        public array $removedPages = [],
    ) {
    }

    public function uuid(string $kind, string $key): string
    {
        return ($this->lookup)($kind, $key);
    }

    public function media(string $key): string
    {
        return $this->media[$key] ?? throw new \InvalidArgumentException('Unknown set media key.');
    }

    public function page(string $id): string
    {
        return $this->pages[$id] ?? throw new \InvalidArgumentException('Unknown set page.');
    }
}
