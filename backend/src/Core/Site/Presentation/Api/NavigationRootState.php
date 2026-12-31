<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Application\NavigationRootRemoval;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Presentation\Api\Resource\NavigationRootCatalog;
use Symfony\Component\HttpFoundation\Request;

/** @implements ProviderInterface<NavigationRootCatalog>
 * @implements ProcessorInterface<mixed, NavigationRootCatalog> */
final readonly class NavigationRootState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private NavigationRoots $roots, private NavigationRootRemoval $removal)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): NavigationRootCatalog
    {
        if (isset($uriVariables['key'])) {
            return new NavigationRootCatalog(removal: $this->removal->preview((string) $uriVariables['key']));
        }

        return new NavigationRootCatalog(...$this->roots->catalog());
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): NavigationRootCatalog
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request || \strlen($request->getContent()) > 32768) {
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
            $this->removal->remove($key ?? '', $body);
        } elseif (str_ends_with($uri, '/reorder')) {
            $this->roots->reorder($body);
        } else {
            $this->roots->save($key, $body);
        }

        return new NavigationRootCatalog(...$this->roots->catalog());
    }
}
