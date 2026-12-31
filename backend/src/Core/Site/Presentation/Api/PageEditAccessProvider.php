<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\ReadLegalDocuments;
use App\Core\Site\Presentation\Api\Resource\PageEditAccess;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<PageEditAccess> */
final readonly class PageEditAccessProvider implements ProviderInterface
{
    public function __construct(private PageContent $content, private PageStore $pages, private NavigationStore $entries, private NavigationRoots $roots, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): PageEditAccess
    {
        $path = $operation instanceof HttpOperation ? $operation->getUriTemplate() ?? '' : '';
        $legal = str_contains($path, '/legal/');

        if (!$this->authorization->isGranted('admin.access') || !$this->authorization->isGranted($legal ? 'legal.read' : 'blog.read')) {
            throw new AccessDeniedException();
        }

        if ($legal) {
            if (!\in_array($uriVariables['kind'] ?? '', ReadLegalDocuments::KINDS, true) || !\in_array($uriVariables['locale'] ?? '', ReadLegalDocuments::LOCALES, true)) {
                throw new NotFoundHttpException();
            }

            return new PageEditAccess();
        }
        $id = (string) ($uriVariables['id'] ?? '');

        if (1 !== preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/D', $id)) {
            throw new NotFoundHttpException();
        }

        if (str_contains($path, '/content/')) {
            if (null === $this->content->row($id)) {
                throw new NotFoundHttpException();
            }

            return new PageEditAccess();
        }
        $page = $this->pages->get($id);
        $entryId = 'listing' === $page?->kind ? $page->ownerId : $id;

        foreach ($this->roots->roots() as $root) {
            foreach ($this->entries->entries($root->id) as $entry) {
                if ($entry->id === $entryId && ('group' === $entry->targetType || ('listing' === $page?->kind && 'managed' === $entry->targetType))) {
                    return new PageEditAccess(entryId: $entryId, root: $root->id);
                }
            }
        }

        throw new NotFoundHttpException();
    }
}
