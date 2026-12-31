<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Presentation\Api\Resource\FormTokenResource;
use Symfony\Component\HttpFoundation\Request;

/** @implements ProviderInterface<FormTokenResource> */
final readonly class FormTokenProvider implements ProviderInterface
{
    public function __construct(private FormTokens $tokens)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): FormTokenResource
    {
        $request = $context['request'] ?? null;
        $token = $this->tokens->issueFromQuery($request instanceof Request ? $request->query->all() : []);

        return new FormTokenResource($token->ts0, $token->ts, $token->nonce, $token->sig);
    }
}
