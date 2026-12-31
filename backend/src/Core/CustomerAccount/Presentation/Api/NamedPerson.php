<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** The customer and the person a staff route names: `{id}` and `{personId}` (plan 31, R-31-138). */
final class NamedPerson
{
    /**
     * @param array<string, mixed> $uriVariables
     *
     * @return array{CustomerId, PersonId}
     */
    public static function in(array $uriVariables): array
    {
        $customer = $uriVariables['id'] ?? null;
        $person = $uriVariables['personId'] ?? null;

        return \is_string($customer) && \is_string($person)
            ? [new CustomerId(strtolower($customer)), new PersonId(strtolower($person))]
            : throw new NotFoundHttpException();
    }
}
