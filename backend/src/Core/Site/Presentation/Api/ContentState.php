<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Site\Application\ReadContent;
use App\Core\Site\Application\ReadPages;
use App\Core\Site\Application\WritePages;
use App\Core\Site\Presentation\Api\Resource\ContentAdmin;
use App\Core\Site\Presentation\Api\Resource\ContentItem;
use App\Core\Site\Presentation\Api\Resource\PagesAdmin;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** The Content area: a read model of content with its placements, and placement changes that reuse the structure write path.
 * @implements ProviderInterface<ContentAdmin|ContentItem>
 * @implements ProcessorInterface<mixed, PagesAdmin|null> */
final readonly class ContentState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private ReadContent $read, private ReadPages $pages, private WritePages $write, private AuthorizationCheckerInterface $authorization)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContentAdmin|ContentItem
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request || !$this->authorization->isGranted('blog.read')) {
            throw new AccessDeniedException();
        }

        if (ContentItem::class === ($operation->getOutput()['class'] ?? null)) {
            return new ContentItem(...$this->read->get((string) ($uriVariables['id'] ?? '')));
        }
        $q = $request->query;
        $flag = $q->get('notPlaced');
        $status = $q->get('status');
        $language = $q->get('language');
        $kind = $q->get('kind');

        foreach (['search', 'status', 'language', 'kind', 'sort', 'direction', 'tag'] as $name) {
            if ($q->has($name) && !\is_string($q->all()[$name])) {
                throw new BadRequestHttpException();
            }
        }

        return new ContentAdmin(...$this->read->list($q->getString('search'), \is_string($status) && '' !== $status ? $status : null, \is_string($language) && '' !== $language ? $language : null, 'true' === $flag || '1' === $flag, \is_string($kind) && '' !== $kind ? $kind : null, $q->has('sort') ? $q->getString('sort') : null, $q->getString('direction', 'desc'), $q->getInt('page', 1), $q->getInt('pageSize', 25), $q->has('tag') ? $q->getString('tag') : null));
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?PagesAdmin
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $root = $request->query->getString('root', 'nav:main');
        $id = (string) ($uriVariables['id'] ?? '');

        if ($operation instanceof Delete) {
            $this->write->removePlacement($id, (string) ($uriVariables['entryId'] ?? ''), ['revision' => $request->query->getInt('revision', -1), 'routesRevision' => $request->query->getString('routesRevision'), 'confirmMembershipRemoval' => 'true' === $request->query->get('confirmMembershipRemoval'), 'confirm' => 'true' === $request->query->get('confirm'), 'confirmPaths' => 'true' === $request->query->get('confirmPaths')], $root);

            return null;
        }
        $raw = $request->getContent();

        if (\strlen($raw) > 65536) {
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
        $entryId = $this->write->placeContent($id, $body, $root);

        if (!$this->authorization->isGranted('blog.read')) {
            throw new AccessDeniedException();
        }

        return new PagesAdmin(...$this->pages->admin($root, $entryId));
    }
}
