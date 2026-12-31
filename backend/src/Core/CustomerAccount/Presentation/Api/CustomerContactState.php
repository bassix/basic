<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerContactList;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\CustomerAccount\Presentation\Security\StillSignedIn;
use App\Core\Customers\Application\Person\OwnContacts;
use App\Core\Shared\Application\AccountWriteAdmission;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The contact detail routes of the signed-in person. Person and customer are those of the session, never of the request:
 * the `{id}` of these paths is a contact detail.
 *
 * @implements ProviderInterface<CustomerContactList>
 * @implements ProcessorInterface<mixed, JsonResponse|null>
 */
final readonly class CustomerContactState implements ProviderInterface, ProcessorInterface
{
    public function __construct(
        private TokenStorageInterface $tokens,
        private OwnContacts $contacts,
        private StillSignedIn $signedIn,
        private AccountWriteAdmission $budget,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerContactList
    {
        $user = $this->user();

        return new CustomerContactList(...$this->contacts->list($user->customerId, $user->personId) ?? throw new NotFoundHttpException());
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?JsonResponse
    {
        $user = $this->user();
        $this->budget->admit();
        $body = JsonBody::object($context['request'] ?? null, strictNames: true);
        $signedIn = $this->signedIn->of($user);
        $id = $uriVariables['id'] ?? null;

        if (!\is_string($id)) {
            return new JsonResponse($this->contacts->add($user->customerId, $user->personId, $user->id, $body, $signedIn) ?? throw new NotFoundHttpException(), 201);
        }
        $id = strtolower($id);

        if ($operation instanceof Delete) {
            return $this->contacts->remove($user->customerId, $user->personId, $id, $user->id, $body, $signedIn) ? null : throw new NotFoundHttpException();
        }

        if ($operation instanceof Patch) {
            return new JsonResponse($this->contacts->change($user->customerId, $user->personId, $id, $user->id, $body, $signedIn) ?? throw new NotFoundHttpException());
        }

        throw new \LogicException('Unknown contact detail operation.');
    }

    private function user(): CustomerUser
    {
        $user = $this->tokens->getToken()?->getUser();

        return $user instanceof CustomerUser ? $user : throw new AccessDeniedException();
    }
}
