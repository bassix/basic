<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;

/**
 * The operations of sign-in and sign-out exist for the router and the API description. The customer firewall answers
 * both before any controller: CustomerAuthenticator `POST /api/customer/login`, the logout listener
 * `POST /api/customer/logout`.
 *
 * @implements ProcessorInterface<mixed, never>
 */
final readonly class FirewallHandled implements ProcessorInterface
{
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): never
    {
        throw new \LogicException('The customer firewall answers this route before any controller.');
    }
}
