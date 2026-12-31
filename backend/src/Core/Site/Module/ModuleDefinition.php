<?php

declare(strict_types=1);

namespace App\Core\Site\Module;

use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array OPERATOR = ['operator.read', 'operator.write'];

    private const array LEGAL = ['legal.read', 'legal.write', 'legal.publish'];

    public static function website(): StarterModule
    {
        return new StarterModule(
            context: 'Site',
            kind: 'platform',
            actions: [self::OPERATOR, self::LEGAL],
            grants: [
                Profile::Admin->value     => [...self::OPERATOR, ...self::LEGAL],
                Profile::Editorial->value => self::LEGAL,
            ],
            routes: ['/api/site', '/api/operator', '/api/legal', '/api/admin/operator', '/api/admin/legal'],
            id: ModuleRegistry::WEBSITE,
            position: 0,
            actionPrefixes: ['operator.', 'legal.'],
        );
    }

    public function module(): StarterModule
    {
        return self::website();
    }
}
