<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Blog\Application\CurrentActor;
use App\Core\Blog\Application\PublicationCheck;
use App\Core\Blog\Presentation\Api\Resource\PublicationReferences;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\RateLimiter\RateLimiterFactory;

/** @implements ProviderInterface<PublicationReferences> */
final readonly class PublicationCheckProvider implements ProviderInterface
{
    public function __construct(private PublicationCheck $check, private CurrentActor $actor, #[Autowire(service: 'limiter.publication_check')] private RateLimiterFactory $budget)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): PublicationReferences
    {
        try {
            $limit = $this->budget->create(hash('sha256', $this->actor->id() ?? ''))->consume();
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if (!$limit->isAccepted()) {
            throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
        }
        $request = $context['request'] ?? null;
        $locale = $request instanceof Request && $request->query->has('locale') ? $request->query->getString('locale') : null;

        return new PublicationReferences(...$this->check->forContent((string) ($uriVariables['id'] ?? ''), $locale));
    }
}
