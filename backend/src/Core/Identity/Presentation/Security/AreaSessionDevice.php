<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\Area\AccountDevices;
use App\Core\Identity\Application\Area\SessionDevice;
use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Shared\Application\Clock;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Uid\Uuid;

/**
 * The session and device binding of `DeviceSession` and `DeviceGuard` for an area whose principal is no staff account
 * (plan 31, R-31-21): the same session keys and the same request attribute, so `RememberTokens` works on it unchanged,
 * and a device store that is bound to the entry of the area. The record id is session state, never a browser credential.
 */
final readonly class AreaSessionDevice implements SessionDevice
{
    private const int TOUCH_AFTER = 300;

    public function __construct(private SignedInDevices $devices, private RequestStack $requests, private Clock $clock, private string $entry)
    {
    }

    public function start(string $accountId, int $securityVersion): void
    {
        $request = $this->request();
        $this->end();
        $now = $this->clock->now()->getTimestamp();
        $this->devices->prune($accountId, $now, $securityVersion);
        $device = new SignedInDeviceRecord(
            Uuid::v7()->toRfc4122(),
            $accountId,
            DeviceSession::label($request->headers->get('User-Agent', '')),
            $now,
            $now,
            $now + AccountDevices::SESSION_LIFETIME,
            $securityVersion,
            entry: $this->entry,
        );
        $this->devices->add($device);
        $request->getSession()->set(DeviceSession::KEY, $device->id);
        $request->getSession()->set(DeviceSession::OWNER, $device->userId);
        $request->attributes->set(DeviceSession::LOADED, $device);
    }

    public function holds(string $accountId, int $securityVersion): bool
    {
        $request = $this->request();
        $loaded = $request->attributes->get(DeviceSession::LOADED);
        $id = $request->getSession()->get(DeviceSession::KEY);
        $device = $loaded instanceof SignedInDeviceRecord ? $loaded : (\is_string($id) ? $this->devices->find($id, $accountId) : null);
        $now = $this->clock->now()->getTimestamp();

        if (!$device instanceof SignedInDeviceRecord || $device->userId !== $accountId || $device->entry !== $this->entry
            || $device->securityVersion !== $securityVersion || $device->expiresAt <= $now
        ) {
            return false;
        }
        $request->getSession()->set(DeviceSession::KEY, $device->id);
        $request->getSession()->set(DeviceSession::OWNER, $device->userId);

        if ($device->lastUsedAt <= $now - self::TOUCH_AFTER) {
            $this->devices->touch($device->id, $now, max($now + AccountDevices::SESSION_LIFETIME, $device->expiresAt));
        }

        return true;
    }

    public function id(): ?string
    {
        $id = $this->request()->getSession()->get(DeviceSession::KEY);

        return \is_string($id) ? $id : null;
    }

    public function end(): void
    {
        $request = $this->request();
        $previous = $request->getSession()->remove(DeviceSession::KEY);
        $owner = $request->getSession()->remove(DeviceSession::OWNER);

        if (\is_string($previous) && \is_string($owner)) {
            $this->devices->remove($previous, $owner);
        }
        $request->attributes->remove(DeviceSession::LOADED);
    }

    private function request(): Request
    {
        return $this->requests->getMainRequest() ?? throw new \LogicException('A session device needs a request.');
    }
}
