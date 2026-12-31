<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Shared\Application\AddressHistory;

/** Publication snapshots, never editable draft slugs, establish public history. */
final readonly class PublicPostAddresses
{
    public function __construct(private BlogRepository $blog, private PublicLanguages $public, private AddressHistory $history)
    {
    }
    public function remember(string $id): void
    {
        $post = $this->blog->post($id);

        if (!$post instanceof Post || 'post' !== $post->kind) {
            return;
        }

        $addresses = [];

        foreach ($this->public->of($post) as $locale) {
            $view = $this->public->view($post, $locale);

            if ($view instanceof PublicView) {
                $addresses[] = ['locale' => $locale, 'path' => $view->translation->slug, 'owner' => $id, 'contentId' => $id];
            }
        }
        $this->history->remember('post', $addresses);
    }

    /** @param list<PostTranslation> $translations */
    public function claim(string $id, array $translations): void
    {
        $this->history->claim('post', array_map(static fn (PostTranslation $row): array => ['locale' => $row->locale, 'path' => $row->slug, 'owner' => $id, 'contentId' => $id], $translations));
    }
    public function owner(string $locale, string $slug): ?Post
    {
        // A current, even unpublished, owner takes precedence over a historical address.
        if ($this->blog->translation($locale, $slug) instanceof PostTranslation) {
            return null;
        }
        $id = $this->history->get('post', $locale, $slug)?->owner;

        return null === $id ? null : $this->blog->post($id);
    }
    public function gone(string $locale, string $slug): bool
    {
        $current = $this->blog->translation($locale, $slug);
        $id = $current instanceof PostTranslation ? $current->postId : $this->history->get('post', $locale, $slug)?->owner;

        if (null === $id || $id !== $this->history->get('post', $locale, $slug)?->owner) {
            return false;
        }
        $post = $this->blog->post($id);

        return !$post instanceof Post || $post->trashed || $this->blog->isTrashed($id);
    }
}
