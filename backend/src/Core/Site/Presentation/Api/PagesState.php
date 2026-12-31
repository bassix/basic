<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Content\Application\PageStructure;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\ReadPages;
use App\Core\Site\Application\WriteNavigation;
use App\Core\Site\Application\WritePages;
use App\Core\Site\Presentation\Api\Resource\PagePreview;
use App\Core\Site\Presentation\Api\Resource\PagePublic;
use App\Core\Site\Presentation\Api\Resource\PagesAdmin;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<PagePublic|PagesAdmin>
 * @implements ProcessorInterface<mixed, PagesAdmin|PagePreview|null> */
final readonly class PagesState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private ReadPages $read, private WritePages $write, private AuthorizationCheckerInterface $authorization, private ?PageStructure $v4 = null, private ?WriteNavigation $navigation = null, private ?NavigationStore $entries = null)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): PagePublic|PagesAdmin
    {
        $request = $context['request'] ?? null;

        if (PagePublic::class === $operation->getClass()) {
            return new PagePublic(...$this->read->resolve((string) ($uriVariables['locale'] ?? ''), (string) ($uriVariables['path'] ?? ''), $request instanceof Request ? $request->query->getInt('page', 1) : 1));
        }

        if (!$this->authorization->isGranted(true === $this->v4?->enabled() ? 'structure.read' : 'blog.read')) {
            throw new AccessDeniedException();
        }

        return $this->admin($request instanceof Request ? $request->query->getString('root', 'nav:main') : 'nav:main');
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): PagesAdmin|PagePreview|null
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $root = $request->query->getString('root', 'nav:main');
        $id = isset($uriVariables['id']) ? (string) $uriVariables['id'] : null;

        if ($operation instanceof Delete) {
            if (null !== $id && true === $this->v4?->attached($id)) {
                throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::StateConflict, violations: [['field' => 'entry', 'code' => 'page_attached']]);
            }
            $this->write->delete($id ?? '', ['revision' => $request->query->getInt('revision', -1), 'routesRevision' => $request->query->getString('routesRevision'), 'confirmMembershipRemoval' => 'true' === $request->query->get('confirmMembershipRemoval'), 'confirm' => 'true' === $request->query->get('confirm'), 'confirmPaths' => 'true' === $request->query->get('confirmPaths')], $root);

            return null;
        }
        $raw = $request->getContent();

        if (\strlen($raw) > 2_097_152) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 20, \JSON_THROW_ON_ERROR);
            $wire = json_decode($raw, false, 20, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || !str_starts_with(ltrim($raw), '{')) {
            throw new BadRequestHttpException();
        }

        // Preserve wire objects: associative decoding must never turn members:{} into an intentional [].
        if (\is_array($body['page'] ?? null) && $wire instanceof \stdClass && ($wire->page ?? null) instanceof \stdClass && ($wire->page->members ?? null) instanceof \stdClass) {
            $body['page']['members'] = $wire->page->members;
        }

        if (true === $this->v4?->enabled()) {
            $moving = $operation instanceof HttpOperation && str_ends_with($operation->getUriTemplate() ?? '', '/move');
            $stored = null === $id ? null : array_find($this->entries?->entries($root) ?? [], static fn ($entry): bool => $entry->id === $id);

            if (!$moving && 'category' === $stored?->targetType && !$this->authorization->isGranted('blog.read')) {
                throw new AccessDeniedException();
            }

            if (!$moving && 'managed' === $stored?->targetType && !$this->authorization->isGranted('page.read')) {
                throw new AccessDeniedException();
            }

            if (!$moving && null !== $stored && (isset($body['target']['type']) && $body['target']['type'] !== $stored->targetType)) {
                throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation, violations: [['field' => 'target', 'code' => 'immutable']]);
            }

            if (!$moving && null !== $id && $this->v4->attached($id)) {
                if (!\is_array($body['target'] ?? null) || ($body['target']['type'] ?? null) !== 'managed' || ($body['target']['value'] ?? null) !== $stored?->targetValue || array_key_exists('page', $body) || array_key_exists('content', $body)) {
                    throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation, violations: [['field' => 'target', 'code' => 'immutable']]);
                }
                unset($body['kind'], $body['routesRevision']);
                $this->navigation?->save($id, $body, $root);

                return $this->admin($root, $id);
            }

            if (!$moving && (\in_array($body['kind'] ?? null, ['page', 'listing'], true) || (in_array($body['target']['type'] ?? null, ['managed', 'category'], true) && ('link' !== ($body['kind'] ?? null) || array_key_exists('page', $body) || array_key_exists('content', $body))))) {
                throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation, violations: [['field' => 'page', 'code' => 'editor_required']]);
            }
        }

        if ($operation instanceof HttpOperation && str_ends_with($operation->getUriTemplate() ?? '', '/preview')) {
            return new PagePreview(...$this->write->preview($body, $root));
        }

        if ($operation instanceof HttpOperation && str_ends_with($operation->getUriTemplate() ?? '', '/move')) {
            $this->write->move($id ?? '', $body, $root);
        } else {
            $id = $this->write->save($id, $body, $root);
        }

        if (!$this->authorization->isGranted(true === $this->v4?->enabled() ? 'structure.read' : 'blog.read')) {
            throw new AccessDeniedException();
        }

        return $this->admin($root, $id);
    }
    private function admin(string $root, ?string $id = null): PagesAdmin
    {
        return new PagesAdmin(...$this->read->admin($root, $id));
    }
}
