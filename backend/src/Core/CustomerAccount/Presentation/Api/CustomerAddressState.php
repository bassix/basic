<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerAddressList;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\CustomerAccount\Presentation\Security\StillSignedIn;
use App\Core\Customers\Application\Person\OwnAddresses;
use App\Core\Shared\Application\AccountWriteAdmission;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The address routes of the signed-in customer. The customer is the one of the session, never one of the request: the
 * `{id}` of these paths is an address.
 *
 * @implements ProviderInterface<CustomerAddressList>
 * @implements ProcessorInterface<mixed, JsonResponse|null>
 */
final readonly class CustomerAddressState implements ProviderInterface, ProcessorInterface
{
    public const string DEFAULT = '/customer/addresses/{id}/default';

    public function __construct(
        private TokenStorageInterface $tokens,
        private OwnAddresses $addresses,
        private StillSignedIn $stillSignedIn,
        private AccountWriteAdmission $budget,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerAddressList
    {
        $book = $this->addresses->list($this->user()->customerId) ?? throw new NotFoundHttpException();

        return new CustomerAddressList(...$book);
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?JsonResponse
    {
        $user = $this->user();
        $this->budget->admit();
        $body = JsonBody::object($context['request'] ?? null, strictNames: true);
        $signedIn = $this->stillSignedIn->of($user);
        $id = $uriVariables['id'] ?? null;

        if (!\is_string($id)) {
            return new JsonResponse($this->addresses->add($user->customerId, $user->id, $body, $signedIn) ?? throw new NotFoundHttpException(), 201);
        }
        $id = strtolower($id);

        if ($operation instanceof Delete) {
            return $this->addresses->remove($user->customerId, $id, $user->id, $body, $signedIn) ? null : throw new NotFoundHttpException();
        }

        if ($operation instanceof Patch) {
            $written = $this->addresses->change($user->customerId, $id, $user->id, $body, $signedIn);
        } elseif ($operation instanceof HttpOperation && self::DEFAULT === $operation->getUriTemplate()) {
            $written = $this->addresses->chooseDefault($user->customerId, $id, $user->id, $body, $signedIn);
        } else {
            throw new \LogicException('Unknown address operation.');
        }

        return new JsonResponse($written ?? throw new NotFoundHttpException());
    }

    private function user(): CustomerUser
    {
        $user = $this->tokens->getToken()?->getUser();

        return $user instanceof CustomerUser ? $user : throw new AccessDeniedException();
    }
}
