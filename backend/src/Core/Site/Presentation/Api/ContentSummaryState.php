<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Content\Application\ContentDashboard;
use App\Core\Site\Application\ReadContent;
use App\Core\Site\Presentation\Api\Resource\ContentSummary;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<ContentSummary> */
final readonly class ContentSummaryState implements ProviderInterface
{
    public function __construct(private ReadContent $read, private AuthorizationCheckerInterface $authorization, private ContentDashboard $dashboard)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContentSummary
    {
        if (!$this->authorization->isGranted('blog.read')) {
            throw new AccessDeniedException();
        }

        $summary = $this->dashboard->read();

        if (null !== $summary) {
            return new ContentSummary($summary['pages'], $summary['posts'], $summary['truncated'], $summary['recent']);
        }
        $summary = $this->read->summary();
        $posts = $this->read->summary(recent: 0, kind: 'post');

        return new ContentSummary($summary['pages'], $posts['posts'], $summary['truncated'] || $posts['truncated'], $summary['recent']);
    }
}
