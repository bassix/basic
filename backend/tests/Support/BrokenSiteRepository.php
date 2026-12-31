<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;

final readonly class BrokenSiteRepository implements SiteRepository
{
    public const string SITE_READ = 'site_read';

    #[\Override]
    public function operator(): ?Operator
    {
        throw new \RuntimeException('canary-storage-down-dsn mysql://root:hunter2@db.internal/app');
    }

    #[\Override]
    public function settings(bool $fresh = false, bool $withPreferences = true): ?Settings
    {
        return null;
    }

    #[\Override]
    public function saveSettings(Settings $settings): void
    {
        throw new \LogicException('Read only.');
    }

    #[\Override]
    public function saveOperator(Operator $operator): void
    {
        throw new \LogicException('Read only.');
    }
}
