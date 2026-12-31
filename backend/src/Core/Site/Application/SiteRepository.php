<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;

interface SiteRepository
{
    public function operator(): ?Operator;

    /** A fresh read replaces the managed snapshot. Brand-only readers can skip module preferences. */
    public function settings(bool $fresh = false, bool $withPreferences = true): ?Settings;

    /** Stores a new operator, or the changes of the loaded one; a draft is refused. */
    public function saveOperator(Operator $operator): void;

    /** Stores the values of the given settings in the existing row; only changed columns are written. */
    public function saveSettings(Settings $settings): void;
}
