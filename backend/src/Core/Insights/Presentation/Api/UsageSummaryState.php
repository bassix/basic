<?php

declare(strict_types=1);

namespace App\Core\Insights\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Insights\Application\ReadUsage;
use App\Core\Insights\Presentation\Api\Resource\UsageSummary;
use Symfony\Component\HttpFoundation\Request;

/** @implements ProviderInterface<UsageSummary> */
final readonly class UsageSummaryState implements ProviderInterface
{
    public function __construct(private ReadUsage $read)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): UsageSummary
    {
        $request = $context['request'] ?? null;
        $range = $request instanceof Request ? $request->query->get('range', '7d') : '7d';

        return new UsageSummary(...($this->read)(\is_string($range) ? $range : ''));
    }
}
