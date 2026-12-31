<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Shared\Application\Clock;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AuthenticationCredentialsNotFoundException;

/** One indexed check per authenticated main request, reusing the token lookup on remember-me restoration. */
#[AsEventListener(event: 'kernel.request', priority: 7)]
final readonly class DeviceGuard
{
    public function __construct(private TokenStorageInterface $tokens, private SignedInDevices $devices, private Clock $clock, private \Symfony\Bundle\SecurityBundle\Security $security)
    {
    }
    public function __invoke(RequestEvent $event): void
    {
        if ('staff' !== $this->security->getFirewallConfig($event->getRequest())?->getName()) {
            return;
        }

        if (!$event->isMainRequest() || !$this->tokens->getToken()?->getUser() instanceof StaffUser) {
            return;
        }
        $request = $event->getRequest();
        $user = $this->tokens->getToken()->getUser();
        $loaded = $request->attributes->get(DeviceSession::LOADED);
        $id = $request->getSession()->get(DeviceSession::KEY);
        $device = $loaded instanceof SignedInDeviceRecord ? $loaded : (\is_string($id) ? $this->devices->find($id, $user->getUserIdentifier()) : null);
        $now = $this->clock->now()->getTimestamp();

        if (!$device instanceof SignedInDeviceRecord || $device->userId !== $user->getUserIdentifier() || $device->securityVersion !== $user->securityVersion || $device->expiresAt <= $now || !$user->active) {
            $request->getSession()->invalidate();
            $this->tokens->setToken(null);

            $path = rawurldecode($request->getPathInfo());

            if ('/api/session' === $path || str_starts_with($path, '/api/account/email/')) {
                return;
            }

            throw new AuthenticationCredentialsNotFoundException('The device has ended.');
        }
        $request->getSession()->set(DeviceSession::KEY, $device->id);
        $request->getSession()->set(DeviceSession::OWNER, $device->userId);

        if ($device->lastUsedAt <= $now - 300) {
            $this->devices->touch($device->id, $now, max($now + 43200, $device->expiresAt));
        }
    }
}
