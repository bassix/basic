<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Exception\CookieTheftException;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Security\Core\User\UserProviderInterface;
use Symfony\Component\Security\Http\RememberMe\PersistentRememberMeHandler;
use Symfony\Component\Security\Http\RememberMe\RememberMeDetails;
use Symfony\Component\Security\Http\RememberMe\RememberMeHandlerInterface;

/**
 * Per-request operator lifetime; the persistent-token protocol itself is the installed Symfony implementation.
 *
 * One instance per area (plan 31, R-31-20): each has its own cookie, its own account provider, its own device store and
 * its own sign-out path, so it reads no cookie but its own and its response to a replay removes devices of its own
 * area only, and there only those of the entry the replayed token was issued for (R-31-21). The defaults are the
 * staff area's.
 */
final readonly class StaffRememberMe implements RememberMeHandlerInterface
{
    public const string COOKIE = '__Host-bx_remember';

    /**
     * @param UserProviderInterface<UserInterface> $users
     * @param ?string                              $logoutPath the sign-out path of the area; null is the staff route `api_logout`
     */
    public function __construct(
        private RememberTokens $tokens,
        private UserProviderInterface $users,
        private RequestStack $requests,
        private SignedInDevices $devices,
        private LoggerInterface $securityLogger,
        private \App\Core\Shared\Application\Clock $clock,
        private string $cookie = self::COOKIE,
        private ?string $logoutPath = null,
    ) {
    }
    public function createRememberMeCookie(UserInterface $user): void
    {
        $this->handler()->createRememberMeCookie($user);
        $this->renewCookie();
        $this->securityLogger->info('Remembered device created.', ['event' => 'remember_created', 'userId' => $user->getUserIdentifier()]);
    }
    public function consumeRememberMeCookie(RememberMeDetails $rememberMeDetails): UserInterface
    {
        try {
            $user = $this->handler()->consumeRememberMeCookie($rememberMeDetails);
        } catch (CookieTheftException $exception) {
            $device = $this->requests->getMainRequest()?->attributes->get(DeviceSession::LOADED);

            if ($device instanceof SignedInDeviceRecord) {
                // R-31-21: the devices of the entry the replayed token belongs to, and no other. One account of the
                // staff table can hold devices of both entries, and the store of the staff area covers both.
                $this->devices->removeForEntry($device->userId, $device->entry);
                $this->securityLogger->warning('Remembered token replay detected.', ['event' => 'remember_me_theft', 'userId' => $device->userId, 'entry' => $device->entry]);
            }

            throw $exception;
        }
        $this->renewCookie($rememberMeDetails);
        $this->securityLogger->info('Remembered device restored.', ['event' => 'remember_used', 'userId' => $user->getUserIdentifier()]);

        return $user;
    }
    public function clearRememberMeCookie(): void
    {
        $request = $this->requests->getMainRequest();

        $signOut = null === $this->logoutPath ? 'api_logout' === $request?->attributes->get('_route') : $this->logoutPath === rawurldecode((string) $request?->getPathInfo());

        if (true === $request?->attributes->get(RememberTokens::CONCURRENT) && !$signOut) {
            return;
        }

        if (true === $request?->cookies->has($this->cookie) || true === $request?->attributes->has(\Symfony\Component\Security\Http\RememberMe\ResponseListener::COOKIE_ATTR_NAME)) {
            $this->handler()->clearRememberMeCookie();
        }
    }

    /** Keeps Symfony's validator protocol, renewing only the lifetime of its accepted, standard cookie. */
    private function renewCookie(?RememberMeDetails $accepted = null): void
    {
        $request = $this->requests->getMainRequest() ?? throw new \LogicException('Missing remember-me request.');

        if (true === $request->attributes->get(RememberTokens::PREVIOUS)) {
            return;
        }
        $issued = $request->attributes->get(\Symfony\Component\Security\Http\RememberMe\ResponseListener::COOKIE_ATTR_NAME);
        $details = $issued instanceof \Symfony\Component\HttpFoundation\Cookie && null !== $issued->getValue()
            ? RememberMeDetails::fromRawCookie($issued->getValue()) : $accepted;

        if (!$details instanceof RememberMeDetails) {
            throw new \LogicException('No accepted remember-me details.');
        }
        $expires = $this->clock->now()->getTimestamp() + $this->tokens->lifetime();
        $details = new RememberMeDetails($details->getUserIdentifier(), $expires, $details->getValue());
        $request->attributes->set(
            \Symfony\Component\Security\Http\RememberMe\ResponseListener::COOKIE_ATTR_NAME,
            new \Symfony\Component\HttpFoundation\Cookie($this->cookie, $details->toString(), $expires, '/', null, true, true, false, 'strict')
        );
        $device = $request->attributes->get(DeviceSession::LOADED);
        $id = $device instanceof SignedInDeviceRecord ? $device->id : $request->getSession()->get(DeviceSession::KEY);

        if (\is_string($id)) {
            $this->devices->rememberedUntil($id, $expires);
        }
    }
    private function handler(): PersistentRememberMeHandler
    {
        return new PersistentRememberMeHandler($this->tokens, $this->users, $this->requests, ['name' => $this->cookie, 'lifetime' => $this->tokens->lifetime(), 'path' => '/', 'domain' => null, 'secure' => true, 'httponly' => true, 'samesite' => 'strict'], null, $this->tokens, ['securityVersion']);
    }
}
