<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Presentation\Api\Resource\MediaSummary;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;

/** @implements ProviderInterface<MediaSummary> */
final readonly class MediaSummaryState implements ProviderInterface
{
    public function __construct(private MediaAdmin $admin)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): MediaSummary
    {
        $request = $context['request'] ?? null;
        $recent = $request instanceof Request ? $request->query->getString('recent', '5') : '5';

        if (!in_array($recent, ['0', '5'], true)) {
            throw new BadRequestHttpException();
        }

        return new MediaSummary(...$this->admin->summary((int) $recent));
    }
}
