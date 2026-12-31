<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

/** Reports committed parts without pretending that independent tree transactions form one transaction. */
final class DemoSetProgress
{
    private ?string $part = null;

    /** @var list<string> */
    private array $completed = [];

    public function __construct(private readonly string $name)
    {
    }

    public function start(string $part): void
    {
        if (null !== $this->part) {
            $this->completed[] = $this->part;
        }
        $this->part = $part;
    }

    public function failed(\Throwable $error, ?string $detail = null): \RuntimeException
    {
        return new \RuntimeException(
            ($detail ?? 'Set ' . $this->name . ' load failed.')
            . ' Writing part: ' . ($this->part ?? 'unknown') . '; completed parts: '
            . ([] === $this->completed ? 'none' : implode(', ', array_unique($this->completed)))
            . '. The current part may be partially written. Fix the cause and rerun the same set with --overwrite'
            . ', or restore the verified backup into an isolated stack.',
            $error->getCode(),
            previous: $error,
        );
    }
}
