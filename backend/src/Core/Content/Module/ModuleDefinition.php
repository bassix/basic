<?php

declare(strict_types=1);

namespace App\Core\Content\Module;

use App\Core\Content\Infrastructure\Scheduler\PromoteScheduledPages;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array CONTENT = ['content.publish', 'content.language.manage'];

    private const array NAVIGATION = ['navigation.write'];

    public static function pages(): StarterModule
    {
        return new StarterModule(
            // Preserve the module-id baseline for existing Site and Content literals.
            context: 'Site',
            kind: 'platform',
            actions: [self::CONTENT, self::NAVIGATION],
            grants: [
                Profile::Admin->value     => [...self::CONTENT, ...self::NAVIGATION],
                Profile::Editorial->value => self::CONTENT,
            ],
            routes: ['/api/pages', '/api/admin/pages'],
            schedulerTasks: [
                PromoteScheduledPages::class,
            ],
            id: ModuleRegistry::PAGES,
            position: 5,
            actionPrefixes: ['content.', 'navigation.', 'page.', 'structure.'],
        );
    }

    public function module(): StarterModule
    {
        return self::pages();
    }
}
