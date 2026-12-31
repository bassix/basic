<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

final readonly class RecordObstacle
{
    /**
     * @param bool         $acceptable the operator may go on with `--accept=<code>` and lose what the message names
     * @param list<string> $items      what exactly, one line each: tables, ids or paths, never a value
     */
    public function __construct(public string $code, public string $message, public bool $acceptable = false, public array $items = [])
    {
    }

    /** @return list<string> */
    public function lines(): array
    {
        return [$this->message . ($this->acceptable ? ' Or accept the loss with --accept=' . $this->code . '.' : ''), ...$this->indented()];
    }

    /** @return list<string> the same once the operator has accepted it */
    public function acceptedLines(): array
    {
        return ['Accepted with --accept=' . $this->code . ': ' . $this->message, ...$this->indented()];
    }

    /** @return list<string> */
    private function indented(): array
    {
        return array_map(static fn (string $item): string => '  ' . $item, $this->items);
    }
}
