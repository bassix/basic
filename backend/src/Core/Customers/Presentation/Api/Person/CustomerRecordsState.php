<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Person;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Customers\Application\Person\RelatedRecords;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Customers\Presentation\Api\Resource\Person\CustomerRelated;
use App\Core\Customers\Presentation\Api\Resource\Person\RecordCustomer;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<CustomerRelated|RecordCustomer> */
final readonly class CustomerRecordsState implements ProviderInterface
{
    public function __construct(private RelatedRecords $records, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerRelated|RecordCustomer
    {
        // The action guard already checked; the provider refuses on its own as well.
        if (!$this->authorization->isGranted('customers.read')) {
            throw new AccessDeniedException();
        }
        $may = $this->authorization->isGranted(...);
        $id = strtolower(\is_string($uriVariables['id'] ?? null) ? $uriVariables['id'] : '');

        if (CustomerRelated::class === $operation->getClass()) {
            try {
                return new CustomerRelated($this->records->of($id, $may));
            } catch (UnknownPerson) {
                throw new NotFoundHttpException();
            }
        }
        $kind = \is_string($uriVariables['kind'] ?? null) ? $uriVariables['kind'] : '';

        return new RecordCustomer($this->records->customerFor($kind, $id, $may));
    }
}
