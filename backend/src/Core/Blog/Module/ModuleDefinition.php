<?php

declare(strict_types=1);

namespace App\Core\Blog\Module;

use App\Core\Blog\Application\SettingsSchema;
use App\Core\Blog\Infrastructure\Scheduler\PromoteScheduledLanguages;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array BLOG = ['blog.delete', 'blog.publish', 'blog.read', 'blog.write'];

    /** Blog grants also serve Pages. Content-kind gates decide which operations are available. */
    public static function blog(): StarterModule
    {
        return new StarterModule(
            context: 'Blog',
            kind: 'optional',
            actions: [],
            grants: [
                Profile::Admin->value     => self::BLOG,
                Profile::Editorial->value => self::BLOG,
            ],
            routes: [],
            requires: [ModuleRegistry::PAGES],
            schedulerTasks: [
                PromoteScheduledLanguages::class,
            ],
            settings: SettingsSchema::FIELDS,
            settingsRead: 'settings.content.read',
            settingsWrite: 'settings.content.write',
            settingsPosition: 3,
            id: ModuleRegistry::BLOG,
            position: 6,
            actionPrefixes: ['blog.'],
            public: 4,
        );
    }

    public function module(): StarterModule
    {
        return self::blog();
    }
}
