<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\CustomerActions;
use App\Core\Identity\Application\CustomerDirectory;
use App\Core\Identity\Application\EmailAlreadyInUse;
use App\Core\Identity\Application\StaffInvitations;
use App\Core\Identity\Application\UnknownAccount;
use App\Core\Identity\Presentation\Api\Resource\CustomerAccount;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProcessorInterface<mixed, CustomerAccount|JsonResponse|null> */
final readonly class CustomerAccountProcessor implements ProcessorInterface
{
    private const int BULK_MAX_BYTES = 16000;

    public function __construct(
        private Security $security,
        private CustomerActions $actions,
        private StaffInvitations $invitations,
        private CustomerDirectory $directory,
        private CustomerAccountProvider $provider,
        private \App\Core\Shared\Application\CustomerNumbers $numbers,
        private \App\Core\Identity\Application\CustomerWriteGuard $guard,
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): CustomerAccount|JsonResponse|null
    {
        $actor = $this->security->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() ?? '' : '';
        $body = JsonBody::object($context['request'] ?? null, str_contains($template, '/bulk/') ? self::BULK_MAX_BYTES : JsonBody::MAX_BYTES);
        $action = $operation instanceof Delete ? 'delete' : basename($template);
        $fresh = $this->security->isGranted('IS_AUTHENTICATED_FULLY');

        try {
            if (str_contains($template, '/bulk/')) {
                return new JsonResponse(['results' => $this->actions->bulk($actor, $action, $body, $fresh)]);
            }

            if ('invitations' === $action) {
                $id = $this->invitations->inviteCustomer($actor, $body);
            } else {
                $id = $uriVariables['id'] ?? null;

                if (!is_string($id)) {
                    throw new NotFoundHttpException();
                }

                if ('number' === $action) {
                    $id = strtolower($id);
                    $version = $body['version'] ?? null;

                    if (!is_int($version) || $version < 1) {
                        throw new Rejected(Rejection::Validation);
                    }
                    $this->guard->check($actor, $this->directory->account($id), new \App\Core\Identity\Application\CustomerWrite('edit', $version, $fresh));
                    $this->numbers->correct($actor, true, $id, $body);

                    return null;
                }
                $action = str_ends_with($template, '/{id}') && !$operation instanceof Delete ? 'edit' : $action;
                $this->actions->run($actor, $id, $action, $body, $fresh);
            }

            return $operation instanceof Delete ? null : $this->provider->account($this->directory->one($id), true);
        } catch (UnknownAccount) {
            throw new NotFoundHttpException();
        } catch (EmailAlreadyInUse $conflict) {
            $members = is_string($conflict->accountId) ? ['accountId' => $conflict->accountId] : [];
            $violations = [['field' => 'email', 'code' => $conflict->kind]];

            throw new Rejected(Rejection::AccountExists, violations: $violations, members: $members);
        }
    }
}
