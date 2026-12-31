<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Site\Application\ShareImageSetting;
use Doctrine\DBAL\Connection;

final readonly class SettingsShareImage implements ShareImageSetting
{
    public function __construct(private Connection $db)
    {
    }

    public function key(): ?string
    {
        $key = $this->db->fetchOne('SELECT default_share_image FROM settings WHERE id = 1');

        return \is_string($key) ? $key : null;
    }
}
