<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\SignedInDevices;
use App\Core\Shared\Application\RememberedDevicePolicy;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Authentication\RememberMe\PersistentToken;
use Symfony\Component\Security\Core\Authentication\RememberMe\PersistentTokenInterface;
use Symfony\Component\Security\Core\Authentication\RememberMe\TokenProviderInterface;
use Symfony\Component\Security\Core\Authentication\RememberMe\TokenVerifierInterface;
use Symfony\Component\Security\Core\Exception\AuthenticationException;
use Symfony\Component\Security\Core\Exception\CookieTheftException;

/** Storage adapter only: cookie generation, signature binding and rotation belong to Symfony. */
final readonly class RememberTokens implements TokenProviderInterface, TokenVerifierInterface
{
    public const string PREVIOUS = '_staff_previous_validator';
    public const string CONCURRENT = '_staff_concurrent_rotation';
    public function __construct(private SignedInDevices $devices, private RequestStack $requests, private RememberedDevicePolicy $policy, private string $secret, private \App\Core\Shared\Application\Clock $clock)
    {
    }
    public function lifetime(): int
    {
        return $this->policy->days() * 86400;
    }
    public function loadTokenBySeries(string $series): PersistentTokenInterface
    {
        $device = $this->devices->bySeries($series);

        if (!$device instanceof \App\Core\Identity\Application\SignedInDeviceRecord || null === $device->validatorHash || null === $device->tokenUsedAt || $device->expiresAt <= $this->clock->now()->getTimestamp() || $device->tokenUsedAt + $this->lifetime() <= $this->clock->now()->getTimestamp()) {
            throw new AuthenticationException('The device has ended.');
        }
        $hash = $device->validatorHash;
        $usedAt = $device->tokenUsedAt;
        $this->request()->attributes->set(DeviceSession::LOADED, $device);
        $this->request()->getSession()->set(SessionEntry::KEY, $device->entry);

        return new PersistentToken($device->userId, $series, $hash, new \DateTimeImmutable('@' . $usedAt));
    }
    public function createNewToken(PersistentTokenInterface $token): void
    {
        $id = $this->request()->getSession()->get(DeviceSession::KEY);

        if (!\is_string($id)) {
            throw new \LogicException('A remembered sign-in needs its device record.');
        }
        $this->devices->remember($id, $token->getSeries(), $this->hash($token->getTokenValue()), $this->clock->now()->getTimestamp(), $this->clock->now()->getTimestamp() + $this->lifetime());
    }
    public function deleteTokenBySeries(string $series): void
    {
        $device = $this->devices->bySeries($series);

        if ($device instanceof \App\Core\Identity\Application\SignedInDeviceRecord) {
            $this->devices->remove($device->id, $device->userId);
        }
    }
    public function verifyToken(PersistentTokenInterface $token, #[\SensitiveParameter] string $tokenValue): bool
    {
        $hash = $this->hash($tokenValue);

        if (hash_equals($token->getTokenValue(), $hash)) {
            return true;
        }
        $device = $this->request()->attributes->get(DeviceSession::LOADED);
        $valid = $device instanceof \App\Core\Identity\Application\SignedInDeviceRecord
            && $this->previousIsValid($device, $hash);

        if ($valid) {
            // A concurrent response must not replace the newer cookie with this older value.
            $this->request()->attributes->set(self::PREVIOUS, true);
        }

        return $valid;
    }
    public function updateExistingToken(PersistentTokenInterface $token, #[\SensitiveParameter] string $tokenValue, \DateTimeInterface $lastUsed): void
    {
        if (true === $this->request()->attributes->get(self::PREVIOUS)) {
            // Acceptance belongs to this request, not to a second clock check at Symfony's rotation boundary.
            $this->request()->attributes->set(self::CONCURRENT, true);

            throw new AuthenticationException('A previous validator cannot rotate the device token.');
        }

        if (!$this->devices->rotate($token->getSeries(), $token->getTokenValue(), $this->hash($tokenValue), $this->clock->now()->getTimestamp(), $this->clock->now()->getTimestamp() + $this->lifetime())) {
            $current = $this->devices->bySeries($token->getSeries());

            if (!$current instanceof \App\Core\Identity\Application\SignedInDeviceRecord || $this->previousIsValid($current, $token->getTokenValue())) {
                $this->request()->attributes->set(self::CONCURRENT, true);

                throw new AuthenticationException('A concurrent device operation completed first.');
            }

            throw new CookieTheftException('The device token was replayed outside the concurrent-use window.');
        }
    }
    public function updateToken(string $series, #[\SensitiveParameter] string $tokenValue, \DateTimeInterface $lastUsed): void
    {
        // Symfony invokes TokenVerifierInterface::updateExistingToken first: its CAS is the sole write.
    }
    private function previousIsValid(\App\Core\Identity\Application\SignedInDeviceRecord $device, string $hash): bool
    {
        $now = $this->clock->now()->getTimestamp();

        return null !== $device->previousValidatorHash && null !== $device->tokenUsedAt
            && $device->tokenUsedAt <= $now && $now <= $device->tokenUsedAt + 60
            && hash_equals($device->previousValidatorHash, $hash);
    }
    private function hash(#[\SensitiveParameter] string $value): string
    {
        $digest = strstr($value, '.');

        return hash_hmac('sha256', $value, $this->secret) . (false === $digest ? '' : $digest);
    }
    private function request(): \Symfony\Component\HttpFoundation\Request
    {
        return $this->requests->getMainRequest() ?? throw new \LogicException('A remember-me operation needs a request.');
    }
}
