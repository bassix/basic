<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Application\StaffDirectory;
use App\Core\Identity\Application\UnknownAccount;
use App\Core\Identity\Presentation\Api\Resource\StaffAccount;
use App\Core\Identity\Presentation\Security\DeviceSession;
use App\Core\Identity\Presentation\Security\StaffSessionRenewal;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\JsonBody;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * Profile change, deactivation/reactivation and trash/restore/purge by the signed-in admin (R-32-34, R-32-31 step 9), each answered with the account as
 * the user list shows it. Origin and content type were checked before (R-95-38).
 *
 * @implements ProcessorInterface<mixed, StaffAccount|null>
 */
final readonly class StaffAccessProcessor implements ProcessorInterface
{
    public function __construct(
        private Security $security,
        private StaffAccess $access,
        private StaffDirectory $directory,
        private StaffSessionRenewal $renewal,
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?StaffAccount
    {
        $actorId = $this->security->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $id = (string) ($uriVariables['id'] ?? '');
        $template = $operation instanceof HttpOperation ? (string) $operation->getUriTemplate() : '';

        try {
            if ($operation instanceof Delete) {
                $this->access->delete($actorId, $id);

                return null;
            }

            if (str_ends_with($template, '/end-sessions')) {
                $this->access->endSessions($actorId, $id);
            } elseif (str_ends_with($template, '/deactivate')) {
                $this->access->deactivate($actorId, $id);
            } elseif (str_ends_with($template, '/reactivate')) {
                $body = JsonBody::object($context['request'] ?? null);
                $notify = $body['notify'] ?? false;

                if (!is_bool($notify) || [] !== array_diff(array_keys($body), ['notify'])) {
                    throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation);
                }
                $this->access->reactivate($actorId, $id, $notify);
            } elseif (str_ends_with($template, '/trash')) {
                $this->access->trash($actorId, $id);
            } elseif (str_ends_with($template, '/restore')) {
                $this->access->restore($actorId, $id);
            } else {
                $this->changeProfiles($actorId, $id, $context);
            }

            return StaffAccount::of($this->directory->one($id));
        } catch (UnknownAccount) {
            throw new NotFoundHttpException();
        }
    }

    /** @param array<string, mixed> $context */
    private function changeProfiles(string $actorId, string $id, array $context): void
    {
        $identity = $this->security->getUser();
        $request = $context['request'] ?? null;

        if (!$identity instanceof StaffUser || !$request instanceof Request) {
            throw new AccessDeniedException();
        }
        $firewall = $this->security->getFirewallConfig($request)?->getName() ?? throw new AccessDeniedException();
        $device = $request->getSession()->get(DeviceSession::KEY);
        $change = $this->access->changeProfiles($actorId, $id, JsonBody::object($context['request'] ?? null), $identity->securityVersion, \is_string($device) ? $device : null);

        if ($actorId === $id) {
            ($this->renewal)($request, $change, $firewall);
        }
    }
}
