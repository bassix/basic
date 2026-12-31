<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Site\Application\NavigationCategoryTargets;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

#[AsDecorator(NavigationCategoryTargets::class)]
final readonly class PublishedCategoryTargets implements NavigationCategoryTargets
{
    public function __construct(#[AutowireDecorated] private NavigationCategoryTargets $inner, private ContentModel $model, private PublishedPosts $posts)
    {
    }

    public function entries(?array $ids = null): array
    {
        return 'v4' === $this->model->value ? (null === $ids ? $this->posts->categoryChoices() : $this->posts->categoryTargets($ids)) : $this->inner->entries();
    }
}
