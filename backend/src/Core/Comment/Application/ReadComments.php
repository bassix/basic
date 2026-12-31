<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Content\Application\CommentPost;
use App\Core\Content\Application\CommentPosts;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

final readonly class ReadComments
{
    public function __construct(
        private CommentPosts $posts,
        private Comments $comments,
        private CommentPolicy $policy,
        private ModuleGate $modules,
    ) {
    }

    public function __invoke(string $post, string $locale, int $page): CommentPage
    {
        if (!$this->modules->isActive(ModuleRegistry::COMMENTS) || $page < 1) {
            throw new NotFoundHttpException();
        }
        $published = $this->posts->find($post, $locale);

        if (!$published instanceof CommentPost) {
            throw new NotFoundHttpException();
        }
        $result = $this->comments->publicPage($post, $locale, $page);

        if ($page > $result->pages) {
            throw new NotFoundHttpException();
        }

        return new CommentPage(
            $result->count,
            $result->page,
            $result->pages,
            $result->items,
            $this->policy->state($published->open, $published->customersOnly),
        );
    }
}
