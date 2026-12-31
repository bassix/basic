<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;

/** Models a build-out that grants writing separately from publication (blog.publish, content.publish) and from the language decisions, through the real catalog/voter path. */
final class BlogPermissions implements PermissionCatalog
{
    public bool $publish = true;
    public bool $blogRead = true;
    public bool $blogDelete = true;

    /** Models an operator who withholds the decision that a language is not planned or removed (`content.language.manage`). */
    public bool $manage = true;
    public bool $mediaPublish = true;
    public bool $mediaRead = true;

    public function __construct(private readonly PermissionCatalog $inner)
    {
    }

    public function actionsFor(Profile|string ...$profiles): array
    {
        $actions = $this->inner->actionsFor(...$profiles);

        return array_values(array_filter($actions, fn (string $action): bool => ($this->blogRead || 'blog.read' !== $action) && ($this->blogDelete || 'blog.delete' !== $action) && ($this->publish || !\in_array($action, ['blog.publish', 'content.publish'], true)) && ($this->manage || 'content.language.manage' !== $action) && ($this->mediaPublish || 'media.publish' !== $action) && ($this->mediaRead || 'media.read' !== $action)));
    }
}
