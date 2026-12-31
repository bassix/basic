<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Site\Application\CommentRulesReader;

/** The public audience has no visitor-specific variant. */
final readonly class CommentPolicy
{
    public function __construct(public bool $customersOnly = false, private ?CommentRulesReader $rules = null)
    {
    }

    public function customersOnly(): bool
    {
        return $this->rules instanceof CommentRulesReader ? ($this->rules)()->customersOnly ?? false : ($this->customersOnly);
    }

    public function state(bool $open, ?bool $customersOnly = null): string
    {
        return $open ? (($this->customersOnly || ($customersOnly ?? $this->customersOnly())) ? 'customers' : 'open') : 'closed';
    }
}
