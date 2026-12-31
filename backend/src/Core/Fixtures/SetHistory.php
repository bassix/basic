<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

/** Only receipt identities and inert delivery values cross the section boundary. */
final class SetHistory
{
    /** @var array<int, list<string>> */
    public array $ids = [];

    /** @var list<array{string, string, string, string, string, \DateTimeImmutable, string}> */
    public array $deliveries = [];

    public function receipt(int $kind, string $id): void
    {
        $this->ids[$kind][] = $id;
    }

    /** @param string $role who the mail was for, as the mail log names it; a section that says nothing means a visitor */
    public function delivery(string $occasion, string $ref, string $address, string $subject, string $state, \DateTimeImmutable $at, string $role = 'visitor'): void
    {
        $this->deliveries[] = [$occasion, $ref, $address, $subject, $state, $at, $role];
    }
}
