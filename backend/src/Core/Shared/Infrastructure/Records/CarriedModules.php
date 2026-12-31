<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Module\ModuleRegistry;

/** Which modules are on, and their settings. A module this release does not have is named and left out. */
final readonly class CarriedModules implements CarriedRecords
{
    public function tables(): array
    {
        return [
            new RecordTable('Settings', 'module_state', 'module_id active:bool updated_at:time fragment_confirmed:bool', ['module_id'], [['module_id']], adapt: fn (array $row, RecordReferences $references): ?array => $this->known($row, (string) $row['module_id'], $references), since: ['fragment_confirmed' => null]),
            new RecordTable('Settings', 'module_settings', 'module setting_key setting_value:json version:int updated_at:time', ['module', 'setting_key'], [['module', 'setting_key']], adapt: fn (array $row, RecordReferences $references): ?array => $this->known($row, (string) $row['module'], $references)),
        ];
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>|null
     */
    private function known(array $row, string $module, RecordReferences $references): ?array
    {
        if (isset(ModuleRegistry::all()[$module])) {
            return $row;
        }
        $references->note('Settings of a module that this release does not have', $module);

        return null;
    }
}
