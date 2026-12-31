<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Mail\Application\ModuleMailRecords;
use App\Core\Shared\Application\RetainedModuleData;
use App\Core\Shared\Module\ModuleRegistry;

/** Retained records, including trash, require disclosure even while the feature is off. */
final readonly class RetainedNewsletterMailData implements RetainedModuleData
{
    public function __construct(private ModuleMailRecords $records)
    {
    }

    public function existsFor(string $module): bool
    {
        return ModuleRegistry::NEWSLETTER === $module && $this->records->exists($this->kinds());
    }

    public function counts(): array
    {
        return ['mail' => $this->records->count($this->kinds())];
    }

    public function targets(): iterable
    {
        foreach ($this->records->targets($this->kinds()) as $id) {
            yield 'mail' => $id;
        }
    }

    /** @return list<string> */
    private function kinds(): array
    {
        return array_values(ModuleRegistry::all()[ModuleRegistry::NEWSLETTER]->mailKinds);
    }
}
