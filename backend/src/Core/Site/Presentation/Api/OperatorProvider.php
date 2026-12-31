<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Presentation\Api\Resource\OperatorPublic;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<OperatorPublic> */
final readonly class OperatorProvider implements ProviderInterface
{
    public function __construct(private GetPublicOperator $getPublicOperator)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): OperatorPublic
    {
        $operator = ($this->getPublicOperator)();

        return null === $operator ? throw new NotFoundHttpException(headers: ['Cache-Control' => 'no-store']) : new OperatorPublic(...[...$operator, 'contacts' => new \ArrayObject($operator['contacts'])]);
    }
}
