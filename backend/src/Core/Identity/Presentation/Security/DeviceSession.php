<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Shared\Application\Clock;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Uid\Uuid;

/** The opaque record id is session state, never a browser credential. */
final readonly class DeviceSession
{
    public const string KEY = '_staff_device';
    public const string OWNER = '_staff_device_owner';
    public const string LOADED = '_staff_device_loaded';
    public function __construct(private SignedInDevices $devices, private Clock $clock)
    {
    }
    public function start(Request $request, StaffUser $user): SignedInDeviceRecord
    {
        $this->revoke($request);
        $now = $this->clock->now()->getTimestamp();
        $this->devices->prune($user->getUserIdentifier(), $now, $user->securityVersion);
        $device = new SignedInDeviceRecord(
            Uuid::v7()->toRfc4122(),
            $user->getUserIdentifier(),
            self::label($request->headers->get('User-Agent', '')),
            $now,
            $now,
            $now + SignedInDevices::SESSION_LIFETIME,
            $user->securityVersion,
            entry: SessionEntry::of($request, $user),
        );
        $this->devices->add($device);
        $request->getSession()->set(self::KEY, $device->id);
        $request->getSession()->set(self::OWNER, $device->userId);
        $request->attributes->set(self::LOADED, $device);

        return $device;
    }

    /** Revoke before clearing session attributes, which hold the previous device's owner and id. */
    public function revoke(Request $request): void
    {
        $previous = $request->getSession()->remove(self::KEY);
        $owner = $request->getSession()->remove(self::OWNER);

        if (\is_string($previous) && \is_string($owner)) {
            $this->devices->remove($previous, $owner);
        }
        $request->attributes->remove(self::LOADED);
    }
    public static function label(string $agent): string
    {
        $agent = substr($agent, 0, 1024);
        $browser = match (true) {
            str_contains($agent, 'Edg/')     => 'Edge',
            str_contains($agent, 'Firefox/') => 'Firefox',
            str_contains($agent, 'Chrome/')  => 'Chrome',
            str_contains($agent, 'Safari/')  => 'Safari',
            default                          => 'Browser',
        };
        $system = match (true) {
            str_contains($agent, 'Android')                              => 'Android',
            str_contains($agent, 'iPhone'), str_contains($agent, 'iPad') => 'iOS',
            str_contains($agent, 'Windows')                              => 'Windows',
            str_contains($agent, 'Macintosh')                            => 'macOS',
            str_contains($agent, 'Linux')                                => 'Linux',
            default                                                      => '',
        };

        return '' === $system ? $browser : $browser . ' · ' . $system;
    }
}
