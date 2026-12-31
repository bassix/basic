<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Person;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ManageContacts;
use App\Core\Customers\Application\Person\UnknownContact;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Customers\Presentation\Api\Resource\Person\CustomerContactBook;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The contact detail routes of staff. Permission and fresh password are the action guard's, from the route defaults.
 *
 * @implements ProviderInterface<CustomerContactBook>
 * @implements ProcessorInterface<mixed, JsonResponse|null>
 */
final readonly class PersonContactState implements ProviderInterface, ProcessorInterface
{
    public function __construct(
        private ManageContacts $contacts,
        private TokenStorageInterface $tokens,
        private AuthorizationCheckerInterface $authorization,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerContactBook
    {
        $customer = $this->customer($uriVariables);

        // The action guard already checked; the provider refuses on its own as well.
        if (!$this->authorization->isGranted('customers.read')) {
            throw new AccessDeniedException();
        }

        try {
            return new CustomerContactBook(...$this->contacts->list($customer, Viewer::Staff));
        } catch (UnknownPerson) {
            throw new NotFoundHttpException();
        }
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?JsonResponse
    {
        $customer = $this->customer($uriVariables);
        $actor = $this->tokens->getToken()?->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $body = JsonBody::object($context['request'] ?? null, strictNames: true);
        $id = $uriVariables['contactId'] ?? null;

        try {
            if (!\is_string($id)) {
                return new JsonResponse($this->contacts->add($customer, Viewer::Staff, $actor, $body), 201);
            }
            $id = strtolower($id);

            if ($operation instanceof Delete) {
                $this->contacts->remove($customer, $id, Viewer::Staff, $actor, $body);

                return null;
            }

            return $operation instanceof Patch
                ? new JsonResponse($this->contacts->change($customer, $id, Viewer::Staff, $actor, $body))
                : throw new NotFoundHttpException();
        } catch (UnknownPerson|UnknownContact) {
            throw new NotFoundHttpException();
        }
    }

    /** @param array<string, mixed> $uriVariables */
    private function customer(array $uriVariables): CustomerId
    {
        $id = $uriVariables['id'] ?? null;

        return \is_string($id) ? new CustomerId(strtolower($id)) : throw new NotFoundHttpException();
    }
}
