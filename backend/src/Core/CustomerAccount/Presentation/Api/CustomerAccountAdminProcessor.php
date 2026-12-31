<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\InviteCustomer;
use App\Core\CustomerAccount\Application\ManageCustomerAccess;
use App\Core\CustomerAccount\Application\StaffAccountChange;
use App\Core\CustomerAccount\Application\UnknownHolder;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The staff actions on a customer account (plan 31, 6.3): invitation, resend, deactivation and reactivation. Permission,
 * `admin.access` and the fresh password are checked by the action guard from the operation's route defaults before any
 * body is read. The paths belong to Customers, whose gate answers when that module is off; the customer area answers
 * here. An action on an account names the customer and the person in the path (R-31-138); a bulk action names customers
 * and means every account of each. Every action answers the id of the customer and the version after it.
 *
 * @implements ProcessorInterface<mixed, JsonResponse>
 */
final readonly class CustomerAccountAdminProcessor implements ProcessorInterface
{
    private const int BULK_MAX_BYTES = 16000;

    public function __construct(private CustomerAccountPages $pages, private InviteCustomer $invite, private ManageCustomerAccess $access, private ModuleGate $modules, private TokenStorageInterface $tokens)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $actor = $this->tokens->getToken()?->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();

        if (!$this->modules->isActive(ModuleRegistry::CUSTOMER_ACCOUNT)) {
            throw new NotFoundHttpException();
        }
        $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() ?? '' : '';
        $action = basename($template);

        if (!$this->pages->available && \in_array($action, ['invitations', 'invite', 'resend'], true)) {
            throw new Rejected(Rejection::CustomerPagesUnavailable);
        }

        $bulk = str_contains($template, '/bulk/');
        $body = JsonBody::object($context['request'] ?? null, $bulk ? self::BULK_MAX_BYTES : JsonBody::MAX_BYTES);

        if ($bulk) {
            return new JsonResponse(['results' => match ($action) {
                'deactivate', 'reactivate' => $this->access->bulk($actor, $action, $body),
                default                    => throw new NotFoundHttpException(),
            }]);
        }

        if ('invitations' === $action) {
            return new JsonResponse($this->invite->create($actor, $body), Response::HTTP_CREATED);
        }
        [$customer, $person] = NamedPerson::in($uriVariables);

        try {
            return match ($action) {
                'invite'     => new JsonResponse($this->invite->invite($actor, $customer, $person, $body)),
                'resend'     => new JsonResponse($this->invite->resend($actor, $customer, $person, $body), Response::HTTP_ACCEPTED),
                'deactivate' => new JsonResponse($this->access->deactivate($actor, $customer, $person, StaffAccountChange::version($body))),
                'reactivate' => $this->reactivated($actor, $customer, $person, $body),
                default      => throw new NotFoundHttpException(),
            };
        } catch (UnknownHolder) {
            throw new NotFoundHttpException();
        }
    }

    /** @param array<array-key, mixed> $body */
    private function reactivated(string $actor, CustomerId $customer, PersonId $person, array $body): JsonResponse
    {
        $notify = ManageCustomerAccess::notify($body);

        return new JsonResponse($this->access->reactivate($actor, $customer, $person, StaffAccountChange::version($body), $notify));
    }
}
