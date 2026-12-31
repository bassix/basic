<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Blog\Application\TaxonomyRootRemoval;
use App\Core\Blog\Application\TaxonomyRoots;
use App\Core\Blog\Presentation\Api\Resource\TaxonomyRootCatalog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/** @implements ProviderInterface<TaxonomyRootCatalog>
 * @implements ProcessorInterface<mixed, TaxonomyRootCatalog> */
final readonly class TaxonomyRootState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private TaxonomyRoots $roots, private TaxonomyRootRemoval $removal, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): TaxonomyRootCatalog
    {
        if (isset($uriVariables['key'])) {
            return new TaxonomyRootCatalog(removal: $this->removal->preview((string) $uriVariables['key'], $this->authorization->isGranted('navigation.write')));
        }

        return new TaxonomyRootCatalog(...$this->roots->catalog());
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): TaxonomyRootCatalog
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request || \strlen($request->getContent()) > 12000000) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        try {
            $body = json_decode($request->getContent(), true, 8, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (!\is_array($body) || !str_starts_with(ltrim($request->getContent()), '{')) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $uri = $operation instanceof HttpOperation ? ($operation->getUriTemplate() ?? '') : '';
        $key = isset($uriVariables['key']) ? (string) $uriVariables['key'] : null;

        if (str_ends_with($uri, '/remove')) {
            $this->removal->remove($key ?? '', $body, $this->authorization->isGranted('navigation.write'));
        } elseif (str_ends_with($uri, '/reorder')) {
            $this->roots->reorder($body);
        } else {
            $this->roots->save($key, $body);
        }

        return new TaxonomyRootCatalog(...$this->roots->catalog());
    }
}
