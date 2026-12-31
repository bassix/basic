<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Blog\Presentation\Api\Resource\BlogCategories;
use App\Core\Blog\Presentation\Api\Resource\BlogFeed;
use App\Core\Blog\Presentation\Api\Resource\BlogPage;
use App\Core\Blog\Presentation\Api\Resource\BlogPost;
use App\Core\Blog\Presentation\Api\Resource\BlogSitemap;
use App\Core\Blog\Presentation\Api\Resource\BlogTag;
use App\Core\Blog\Presentation\Api\Resource\BlogTerm;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\PageDiscovery;
use Symfony\Component\HttpFoundation\Request;

/** @implements ProviderInterface<BlogPost|BlogPage|BlogCategories|BlogSitemap|BlogTerm|BlogTag|BlogFeed> */
final readonly class BlogProvider implements ProviderInterface
{
    public function __construct(private ReadBlog $blog, private ReadTaxonomy $taxonomy, private PageDiscovery $pages, private \App\Core\Shared\Application\ModuleGate $modules)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): BlogPost|BlogPage|BlogCategories|BlogSitemap|BlogTerm|BlogTag|BlogFeed
    {
        if (BlogSitemap::class !== $operation->getClass() && !$this->modules->isActive(ModuleRegistry::BLOG)) {
            throw new \Symfony\Component\HttpKernel\Exception\NotFoundHttpException();
        }
        $request = $context['request'] ?? null;
        $locale = $request instanceof Request ? $request->query->getString('locale', 'en') : 'en';

        $uri = $operation instanceof HttpOperation ? ($operation->getUriTemplate() ?? '') : '';
        $kind = str_contains($uri, '/tags') || 'tag' === ($uriVariables['taxonomy'] ?? null) ? 'tags' : 'categories';

        if (BlogTerm::class === $operation->getClass()) {
            $record = $this->taxonomy->resolve($kind, (string) ($uriVariables['locale'] ?? ''), (string) ($uriVariables['path'] ?? ''), tagPaths: 'tags' === $kind ? $this->pages->tagPaths(...) : null);

            return array_key_exists('count', $record) ? new BlogTag(...$record) : new BlogTerm(...$record);
        }

        if (BlogFeed::class === $operation->getClass()) {
            $category = $request instanceof Request ? $request->query->getString('category') : '';

            return new BlogFeed(...$this->pages->feed((string) ($uriVariables['locale'] ?? ''), '' === $category ? null : $category));
        }

        if (BlogSitemap::class === $operation->getClass()) {
            return new BlogSitemap($this->pages->sitemap());
        }

        if (BlogPost::class === $operation->getClass()) {
            $language = (string) ($uriVariables['locale'] ?? '');
            $post = $this->blog->detail($language, (string) ($uriVariables['slug'] ?? ''));

            return new BlogPost(...$this->pages->tagPosts([$post], $language)[0]);
        }

        if (BlogCategories::class === $operation->getClass()) {
            return new BlogCategories(...$this->taxonomy->items($kind, $locale, tagPaths: 'tags' === $kind ? $this->pages->tagPaths(...) : null));
        }
        $page = $request instanceof Request ? $request->query->getString('page', '1') : '1';

        if (1 !== preg_match('/^[1-9][0-9]{0,5}$/D', $page)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $category = $request instanceof Request ? $request->query->getString('category') : '';

        $tag = $request instanceof Request ? $request->query->getString('tag') : '';

        $result = $this->blog->page($locale, (int) $page, '' === $category ? null : $category, tag: '' === $tag ? null : $tag);
        $result['items'] = $this->pages->tagPosts($result['items'], $locale);

        return new BlogPage(...$result);
    }
}
