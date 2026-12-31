<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Mail\Application\ModuleMailRecords;
use App\Core\Shared\Application\ModuleDataEraser;
use App\Core\Shared\Module\ModuleRegistry;

final readonly class EraseNewsletterMailData implements ModuleDataEraser
{
    public function __construct(private ModuleMailRecords $records)
    {
    }

    public function erase(string $module, string $type, string $key): bool
    {
        if (ModuleRegistry::NEWSLETTER !== $module || 'mail' !== $type) {
            return false;
        }
        $this->records->forget(array_values(ModuleRegistry::all()[$module]->mailKinds), $key);

        return true;
    }
}
