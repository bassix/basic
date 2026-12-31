<?php

declare(strict_types=1);

namespace App\Core\Blog\Application\Upgrade;

/** One content of the upgrade report (R-32-83). `action` is `convert`, `refresh`, `unchanged` or `aborted`. */
final readonly class UpgradeRow
{
    public const string CONVERT = 'convert';
    public const string REFRESH = 'refresh';
    public const string UNCHANGED = 'unchanged';
    public const string ABORTED = 'aborted';

    /** @param array<string, string> $languages state by locale */
    public function __construct(public string $id, public string $kind, public string $title, public string $action, public int $blocks, public array $languages, public ?string $reason = null)
    {
    }

    /** @return array{id: string, kind: string, title: string, action: string, blocks: int, languages: array<string, string>, reason: ?string} */
    public function toArray(): array
    {
        return ['id' => $this->id, 'kind' => $this->kind, 'title' => $this->title, 'action' => $this->action, 'blocks' => $this->blocks, 'languages' => $this->languages, 'reason' => $this->reason];
    }
}
