<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\State\SerializerContextBuilderInterface;
use App\Core\Content\Application\ContentModel;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;
use Symfony\Component\HttpFoundation\Request;

/** The optional v4 flag must not add a field to the established v3 site response. */
#[AsDecorator('api_platform.serializer.context_builder')]
final readonly class ContentModelContext implements SerializerContextBuilderInterface
{
    public function __construct(#[AutowireDecorated] private SerializerContextBuilderInterface $decorated, private ContentModel $model)
    {
    }

    public function createFromRequest(Request $request, bool $normalization, ?array $extractedAttributes = null): array
    {
        $context = $this->decorated->createFromRequest($request, $normalization, $extractedAttributes);

        if ($normalization && \in_array($request->getPathInfo(), ['/api/site', '/api/me'], true) && 'v3' === $this->model->value) {
            $context['ignored_attributes'][] = 'contentModel';
        }

        return $context;
    }
}
