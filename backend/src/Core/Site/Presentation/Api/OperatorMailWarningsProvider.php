<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Shared\Application\MailAddressCheck;
use App\Core\Shared\Application\OperatorMailCheck;
use App\Core\Site\Presentation\Api\Resource\OperatorMailWarnings;

/** @implements ProviderInterface<OperatorMailWarnings> */
final readonly class OperatorMailWarningsProvider implements ProviderInterface
{
    public function __construct(private OperatorMailCheck $operator)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): OperatorMailWarnings
    {
        $check = new MailAddressCheck();
        $this->operator->inspect($check, allowUnseeded: false);

        return new OperatorMailWarnings(array_keys($check->missing + $check->reserved + $check->test));
    }
}
