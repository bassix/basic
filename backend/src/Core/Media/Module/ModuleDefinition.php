<?php

declare(strict_types=1);

namespace App\Core\Media\Module;

use App\Core\Identity\Domain\Profile;
use App\Core\Media\Application\MediaProcessed;
use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array MEDIA = ['media.read', 'media.upload', 'media.update', 'media.publish', 'media.delete'];

    public static function media(): StarterModule
    {
        return new StarterModule(
            context: 'Media',
            kind: 'platform',
            actions: [self::MEDIA],
            grants: [
                Profile::Admin->value     => self::MEDIA,
                Profile::Editorial->value => self::MEDIA,
            ],
            routes: ['/api/media', '/api/media_items', '/api/admin/media', '/api/admin/media-summary', '/media'],
            messages: [
                ProcessMedia::class,
                RegenerateImage::class,
                MediaProcessed::class,
            ],
            id: ModuleRegistry::MEDIA,
            position: 8,
            actionPrefixes: ['media.'],
        );
    }

    public function module(): StarterModule
    {
        return self::media();
    }
}
