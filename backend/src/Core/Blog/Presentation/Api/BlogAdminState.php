<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Blog\Application\ContentModel;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Blog\Application\WriteTaxonomy;
use App\Core\Blog\Presentation\Api\Resource\BlogRecord;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/** @implements ProviderInterface<BlogRecord>
 * @implements ProcessorInterface<mixed, BlogRecord|null> */
final readonly class BlogAdminState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private \App\Core\Site\Application\PageContentLifecycle $pages, private ReadBlog $read, private WriteBlog $write, private ReadTaxonomy $taxonomyRead, private WriteTaxonomy $taxonomyWrite, private AuthorizationCheckerInterface $authorization, private ContentModel $model, private \App\Core\Shared\Application\ModuleGate $modules)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): BlogRecord
    {
        $kind = $this->collection($operation);

        if ('posts' !== $kind && !$this->modules->isActive(ModuleRegistry::BLOG)) {
            throw new \Symfony\Component\HttpKernel\Exception\NotFoundHttpException();
        }

        if (isset($uriVariables['id'])) {
            return 'posts' === $kind ? $this->postRecord((string) $uriVariables['id']) : new BlogRecord(...$this->taxonomyRead->admin($kind, (string) $uriVariables['id'], $this->root($context)));
        }

        if ('posts' !== $kind) {
            $request = $context['request'] ?? null;
            $trash = $request instanceof Request ? $request->query->get('trash', '0') : '0';

            if (!in_array($trash, ['0', '1'], true)) {
                throw new Rejected(Rejection::InvalidRequest);
            }

            $query = $request instanceof Request ? $request->query->all() : [];
            $window = AdminListWindow::read($query, 'tags' === $kind ? 50 : 20);

            if ($window instanceof AdminListWindow) {
                return new BlogRecord(...$this->taxonomyRead->page($kind, $window, $query, $this->root($context), '1' === $trash));
            }

            return new BlogRecord(...$this->taxonomyRead->items($kind, admin: true, root: $this->root($context), trash: '1' === $trash));
        }
        $request = $context['request'] ?? null;
        $page = $request instanceof Request ? $request->query->getString('page', '1') : '1';

        if (1 !== preg_match('/^[1-9][0-9]{0,5}$/D', $page)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        $filters = [];

        foreach (['category', 'tag', 'status', 'language'] as $key) {
            $value = $request instanceof Request ? $request->query->getString($key) : '';
            $filters[$key] = '' === $value ? null : $value;
        }

        $search = $request instanceof Request ? $request->query->getString('q') : '';

        return new BlogRecord(...$this->read->page('en', (int) $page, $filters['category'], true, $filters['tag'], $filters['status'], $filters['language'], $search));
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?BlogRecord
    {
        $kind = $this->collection($operation);

        if ('posts' !== $kind && !$this->modules->isActive(ModuleRegistry::BLOG)) {
            throw new \Symfony\Component\HttpKernel\Exception\NotFoundHttpException();
        }
        $id = isset($uriVariables['id']) ? (string) $uriVariables['id'] : null;
        $uri = $operation instanceof HttpOperation ? ($operation->getUriTemplate() ?? '') : '';
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if (str_ends_with($uri, '/trash') || str_ends_with($uri, '/restore')) {
            if ('posts' !== $kind) {
                $trashed = str_ends_with($uri, '/trash');
                $this->taxonomyWrite->trash($kind, $id ?? '', $trashed, $this->body($request, 2048), $this->root($context));
                $current = $this->taxonomyRead->admin($kind, $id ?? '');

                return $this->authorization->isGranted('blog.read') ? new BlogRecord(...$current) : new BlogRecord(id: $id, usageRevision: $current['usageRevision'], trashed: $trashed);
            }
            $body = $this->body($request, 1024);

            $trashed = str_ends_with($uri, '/trash');
            $unplaced = $trashed && true === ($body['requireUnplaced'] ?? null);

            if ($unplaced) {
                unset($body['requireUnplaced']);
            }

            if (['version'] !== array_keys($body) || !\is_int($body['version']) || $body['version'] < 1) {
                throw new Rejected(Rejection::Validation);
            }
            $version = $this->write->trash($id ?? '', $trashed, $body['version'], $unplaced);

            return $this->authorization->isGranted('blog.read') ? $this->postRecord($id ?? '') : new BlogRecord(id: $id, version: $version, trashed: $trashed);
        }

        if (str_ends_with($uri, '/withdraw')) {
            $this->write->publish($id ?? '', false);

            return $this->postRecord($id ?? '');
        }

        if (str_ends_with($uri, '/publish')) {
            if (strlen($request->getContent()) > 32768) {
                throw new HttpException(413);
            }
            $body = in_array(trim($request->getContent()), ['', '[]'], true) ? [] : $this->body($request, 32768);

            if ([] !== array_diff(array_keys($body), ['releaseMedia', 'listingId', 'placementOnly'])) {
                throw new Rejected(Rejection::Validation);
            }

            if (array_key_exists('releaseMedia', $body) && null === $body['releaseMedia']) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'releaseMedia', 'code' => 'invalid']]);
            }

            if (array_key_exists('placementOnly', $body) && (true !== $body['placementOnly'] || isset($body['releaseMedia']))) {
                throw new Rejected(Rejection::Validation);
            }
            $released = $this->write->publish($id ?? '', true, $body['releaseMedia'] ?? null, WriteBlog::listing($body), $body['placementOnly'] ?? false);

            return $this->postRecord($id ?? '', true, $released);
        }

        if ($operation instanceof Delete) {
            if ('posts' === $kind) {
                $this->write->delete($id ?? '', $this->unplacedVersion($request));
            } else {
                $options = $request->query->all();
                unset($options['root']);

                foreach (['confirm', 'confirmSlugChanges'] as $flag) {
                    if (\array_key_exists($flag, $options)) {
                        $options[$flag] = match ($options[$flag]) {
                            'true'  => true,
                            'false' => false,
                            default => throw new Rejected(Rejection::InvalidRequest),
                        };
                    }
                }

                foreach (['reassignTo', 'childParentId'] as $target) {
                    if ('' === ($options[$target] ?? null)) {
                        $options[$target] = null;
                    }
                }
                $this->taxonomyWrite->delete($kind, $id ?? '', $options, $this->root($context));
            }

            return null;
        }
        $body = $this->body($request);

        if (str_ends_with($uri, '/reorder')) {
            $this->taxonomyWrite->reorder($body, $this->root($context));

            return new BlogRecord(...$this->taxonomyRead->items('categories', admin: true, root: $this->root($context)));
        }

        if (str_ends_with($uri, '/merge')) {
            $id = $this->taxonomyWrite->merge($id ?? '', $body);

            return new BlogRecord(...$this->taxonomyRead->admin('tags', $id));
        }
        $id = 'posts' === $kind ? $this->write->save($id, $body) : $this->taxonomyWrite->save($kind, $id, $body, $this->root($context));

        return 'posts' === $kind ? $this->postRecord($id) : new BlogRecord(...$this->taxonomyRead->admin($kind, $id));
    }

    private function unplacedVersion(Request $request): ?int
    {
        if (!$request->query->has('unplacedVersion')) {
            return null;
        }
        $version = $request->query->getString('unplacedVersion');

        if (1 !== preg_match('/^[1-9][0-9]{0,8}$/D', $version)) {
            throw new Rejected(Rejection::Validation);
        }

        return (int) $version;
    }

    /** @param list<string> $releasedMediaIds */
    private function postRecord(string $id, bool $published = false, array $releasedMediaIds = []): BlogRecord
    {
        $row = $this->read->admin('posts', $id);

        if ($published && 'post' === ($row['kind'] ?? null) && $this->pages->supportsPostPlacement()) {
            $row['paths'] = $this->pages->postPaths($id);
        }

        return new BlogRecord(...$row, blocksStaged: $this->model->hidesBlocks($id), releasedMediaIds: $releasedMediaIds);
    }

    /** @param array<string, mixed> $context */
    private function root(array $context): ?string
    {
        $request = $context['request'] ?? null;

        return $request instanceof Request && $request->query->has('root') ? $request->query->getString('root') : null;
    }

    private function collection(Operation $operation): string
    {
        $uri = $operation instanceof HttpOperation ? ($operation->getUriTemplate() ?? '') : '';

        return str_contains($uri, '/categories') ? 'categories' : (str_contains($uri, '/tags') ? 'tags' : 'posts');
    }

    /** @return array<array-key, mixed> */
    private function body(Request $request, int $limit = 12000000): array
    {
        $raw = $request->getContent();

        if (\strlen($raw) > $limit) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 8, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || !str_starts_with(ltrim($raw), '{')) {
            throw new BadRequestHttpException();
        }

        return $body;
    }
}
