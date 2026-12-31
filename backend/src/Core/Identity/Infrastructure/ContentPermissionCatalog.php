<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure;

use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

#[AsDecorator(PermissionCatalog::class, priority: 0)]
final readonly class ContentPermissionCatalog implements PermissionCatalog
{
    public function __construct(#[AutowireDecorated] private PermissionCatalog $inner, #[Autowire('%app.content_model%')] private string $model)
    {
    }

    public function actionsFor(Profile|string ...$profiles): array
    {
        $actions = $this->inner->actionsFor(...$profiles);

        if ('v4' === $this->model) {
            foreach ($profiles as $profile) {
                $profile = \is_string($profile) ? Profile::fromName($profile) : $profile;

                if (\in_array($profile, [Profile::Admin, Profile::Editorial], true)) {
                    $actions = [...$actions, 'structure.read', 'page.read', 'page.write', 'page.delete', 'page.publish', 'page.language.manage', 'content.read', 'content.write', 'content.delete'];
                }

                if (Profile::Admin === $profile) {
                    $actions[] = 'structure.write';
                }
            }
        }
        $actions = array_values(array_unique($actions));
        sort($actions);

        return $actions;
    }
}
