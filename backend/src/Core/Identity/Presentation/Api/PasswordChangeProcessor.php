<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\ChangeOwnPassword;
use App\Core\Identity\Presentation\Security\DeviceSession;
use App\Core\Identity\Presentation\Security\SessionEntry;
use App\Core\Identity\Presentation\Security\StaffSessionRenewal;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\JsonBody;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * `POST /api/me/change-password` (R-32-33): after the change every session of the account carries an outdated security
 * version and ends at its next request (R-32-30), except this one: it gets a new id (the old row is destroyed) and a
 * token with the new version, so the person stays signed in here. That holds for the version this change wrote and
 * while the device of this session exists; a sign-out or an ending that came meanwhile has the last word, the change
 * counts all the same (StaffSessionRenewal). Answers 204 without a body.
 *
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class PasswordChangeProcessor implements ProcessorInterface
{
    public function __construct(private Security $security, private ChangeOwnPassword $change, private StaffSessionRenewal $renewal)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $id = $this->security->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new AccessDeniedException();
        }
        $firewall = $this->security->getFirewallConfig($request)?->getName();

        if (null === $firewall) {
            throw new AccessDeniedException();
        }
        $body = JsonBody::object($context['request'] ?? null, members: ['currentPassword', 'newPassword']);
        $identity = $this->security->getUser();

        if (!$identity instanceof StaffUser) {
            throw new AccessDeniedException();
        }
        $device = $request->getSession()->get(DeviceSession::KEY);
        ($this->renewal)($request, ($this->change)(
            $id,
            $body['currentPassword'] ?? null,
            $body['newPassword'] ?? null,
            $request->getClientIp() ?? 'unknown',
            SessionEntry::of($request, $identity),
            $identity->securityVersion,
            \is_string($device) ? $device : null,
        ), $firewall, clearRememberCookie: true);

        return null;
    }
}
