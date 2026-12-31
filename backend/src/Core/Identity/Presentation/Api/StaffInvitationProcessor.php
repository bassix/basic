<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\EmailAlreadyInUse;
use App\Core\Identity\Application\StaffDirectory;
use App\Core\Identity\Application\StaffInvitations;
use App\Core\Identity\Application\UnknownAccount;
use App\Core\Identity\Presentation\Api\Resource\StaffAccount;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The invitation operations of the admins (R-32-31): invite, renew, revoke for the signed-in admin as the actor, each
 * answered with the account as the user list shows it. Origin and content type were checked before (R-95-38).
 *
 * @implements ProcessorInterface<mixed, StaffAccount>
 */
final readonly class StaffInvitationProcessor implements ProcessorInterface
{
    public function __construct(private Security $security, private StaffInvitations $invitations, private StaffDirectory $directory)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): StaffAccount
    {
        $actorId = $this->security->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $id = (string) ($uriVariables['id'] ?? '');
        $template = $operation instanceof HttpOperation ? (string) $operation->getUriTemplate() : '';

        try {
            if (str_ends_with($template, '/invite')) {
                $this->invitations->renew($actorId, $id);
            } elseif (str_ends_with($template, '/revoke-invitation')) {
                $this->invitations->revoke($actorId, $id);
            } else {
                $id = $this->invitations->invite($actorId, JsonBody::object($context['request'] ?? null));
            }

            return StaffAccount::of($this->directory->one($id));
        } catch (UnknownAccount) {
            throw new NotFoundHttpException();
        } catch (EmailAlreadyInUse $conflict) {
            $members = is_string($conflict->accountId) ? ['accountId' => $conflict->accountId] : [];
            $violations = [['field' => 'email', 'code' => $conflict->kind]];

            throw new Rejected(Rejection::AccountExists, violations: $violations, members: $members);
        }
    }
}
