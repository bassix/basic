<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

use App\Core\Shared\Domain\ComposedText;

/**
 * A saved filter over subscribers (R-30-21): the criteria `list`, `locale`, `source`, `from` and `to` (the day of the sign-up),
 * all optional; the status is always `confirmed` and nothing behavioural can be stored. A campaign copies the criteria
 * when it is given the segment, so changing a segment later never changes a campaign that is scheduled or sent.
 */
class Segment
{
    /** @param array<string, string> $criteria */
    public function __construct(
        public readonly string $id,
        private string $name,
        private array $criteria,
        public readonly \DateTimeImmutable $createdAt,
    ) {
        $this->name = ComposedText::bounded($name, 120);
    }

    public function name(): string
    {
        return $this->name;
    }

    /** @return array<string, string> */
    public function criteria(): array
    {
        return $this->criteria;
    }

    /** @param array<string, string> $criteria */
    public function change(string $name, array $criteria): void
    {
        $this->name = ComposedText::bounded($name, 120);
        $this->criteria = $criteria;
    }
}
