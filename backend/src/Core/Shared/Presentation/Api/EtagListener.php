<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * API Platform 4.4 honors `etag` only globally (`api_platform.defaults.cache_headers.etag`), which would also tag
 * non-cacheable resources. This listener adds the validator, and answers 304, only for operations that declare
 * `cacheHeaders: ['etag' => true]`; with `'no_cache' => true` as well, a cache must revalidate every use.
 */
#[AsEventListener(event: KernelEvents::RESPONSE)]
final class EtagListener
{
    public function __invoke(ResponseEvent $event): void
    {
        $request = $event->getRequest();
        $operation = $request->attributes->get('_api_operation');
        $response = $event->getResponse();

        if (!$operation instanceof HttpOperation || true !== ($operation->getCacheHeaders()['etag'] ?? null)
            || !$request->isMethodCacheable() || 200 !== $response->getStatusCode() || false === $response->getContent()
        ) {
            return;
        }

        // API Platform skips `no_cache` because Symfony's computed default already reads `no-cache, private`, and `public`
        // then replaces that default: an operation that declares it gets the directive back here.
        if (true === ($operation->getCacheHeaders()['no_cache'] ?? null)) {
            $response->headers->addCacheControlDirective('no-cache');
        }
        $response->setEtag(hash('xxh3', $response->getContent()));
        $response->isNotModified($request);
    }
}
