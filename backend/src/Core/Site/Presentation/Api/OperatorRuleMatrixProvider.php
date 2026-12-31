<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Presentation\Api\Resource\OperatorRuleMatrix;

/** @implements ProviderInterface<OperatorRuleMatrix> */
final readonly class OperatorRuleMatrixProvider implements ProviderInterface
{
    public function __construct(private OperatorRules $rules)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): OperatorRuleMatrix
    {
        return new OperatorRuleMatrix(...$this->rules->matrix);
    }
}
