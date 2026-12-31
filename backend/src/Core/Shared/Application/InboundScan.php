<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** @template T of object */
final readonly class InboundScan
{
    /**
     * @param \Closure(T,?string):bool $matches
     * @param \Closure(?string):void   $checkpoint
     */
    public function __construct(
        public string $sourceKey,
        public \Closure $matches,
        public \Closure $checkpoint,
        public ?string $pending,
        public ?int $through = null,
        public int $since = 0,
        public ?string $address = null,
        public int|float $deadline = PHP_INT_MAX,
    ) {
    }
}
