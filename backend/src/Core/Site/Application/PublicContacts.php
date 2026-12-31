<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/**
 * The only way to read a public contact value. For the masked contacts of the operator (R-95-03) and the legal
 * placeholders (R-95-06), and released mail footer snapshots (#524) only: web responses never carry plain values.
 */
final readonly class PublicContacts
{
    public function __construct(private SiteRepository $site)
    {
    }

    public function value(ContactKind $kind): ?string
    {
        $operator = $this->site->operator();

        return $operator instanceof \App\Core\Site\Domain\Operator ? $kind->valueOf($operator) : null;
    }
}
