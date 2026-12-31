<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Application\CustomerAccounts;
use App\Core\CustomerAccount\Application\CustomerSignIn;
use App\Core\CustomerAccount\Application\CustomerSignInFailed;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerSessionState;
use App\Core\Identity\Application\Area\SessionDevice;
use App\Core\Identity\Application\LoginBudgets;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Exception\AuthenticationException;
use Symfony\Component\Security\Http\Authenticator\AbstractAuthenticator;
use Symfony\Component\Security\Http\Authenticator\Passport\Badge\RememberMeBadge;
use Symfony\Component\Security\Http\Authenticator\Passport\Badge\UserBadge;
use Symfony\Component\Security\Http\Authenticator\Passport\SelfValidatingPassport;
use Symfony\Component\Security\Http\EntryPoint\AuthenticationEntryPointInterface;
use Symfony\Component\Security\Http\RememberMe\RememberMeHandlerInterface;

/**
 * `POST /api/customer/login` with `{ email, password, hp, ts0, ts, nonce, sig }` (plan 31, section 6.1). The order is
 * fixed: honeypot, form token of the purpose `account-login` and of no other (R-31-33; no minimum time, so password
 * managers may submit at once), the sign-in limits (L-SIGNIN: 429 `rate_limited` with `Retry-After`, 503
 * `store_unavailable`), then the credentials. A filled honeypot, a malformed body field, an unknown address, a wrong
 * password, an address that only a staff account holds and an invited, deactivated or trashed customer all end in the
 * same 401 without a session (R-31-56); a missing or foreign token is a 422 with the token's problem code. Success
 * clears all session state, answers 200 with the body of `GET /api/customer/session` and sets a new session id under
 * the customer cookie. The staff session and its cookies are not read or written (R-31-25).
 */
final class CustomerAuthenticator extends AbstractAuthenticator implements AuthenticationEntryPointInterface
{
    public const string PATH = '/api/customer/login';

    private const int MAX_BODY_BYTES = 4096;

    private const string REMEMBER = '_customer_remember_badge';

    public function __construct(
        private readonly FormTokens $tokens,
        private readonly CustomerSignIn $signIn,
        private readonly CustomerAccounts $accounts,
        #[Autowire(service: 'app.customer_login.budgets')]
        private readonly LoginBudgets $budgets,
        private readonly LoggerInterface $securityLogger,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private readonly LockFactory $locks,
        private readonly TokenStorageInterface $tokenStorage,
        private readonly SessionDevice $device,
        #[Autowire(service: 'app.customer_remember_me')]
        private readonly RememberMeHandlerInterface $rememberMe,
    ) {
    }

    public function supports(Request $request): bool
    {
        // Decoded as the router decodes it; the firewall has already placed the path in the customer area.
        return $request->isMethod('POST') && self::PATH === rawurldecode($request->getPathInfo());
    }

    public function authenticate(Request $request): SelfValidatingPassport
    {
        $payload = (array) JsonBody::objectOrList($request, self::MAX_BODY_BYTES);
        $submission = Submission::fromRequest($request, FormTokens::ACCOUNT_LOGIN, $payload);

        if ('' !== $submission->honeypot) {
            throw new CustomerSignInRefused('honeypot');
        }

        if (!$submission->token instanceof FormToken) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $this->tokens->verify(FormTokens::ACCOUNT_LOGIN, $submission->token);
        $email = $payload['email'] ?? null;
        $password = $payload['password'] ?? null;

        $remember = $payload['remember'] ?? false;

        if (!\is_string($email) || !\is_string($password) || !\is_bool($remember)) {
            throw new CustomerSignInRefused('invalid_input');
        }
        $reservedAt = $this->budgets->admit($email, $submission->client);

        try {
            $account = ($this->signIn)($email, $password);
        } catch (CustomerSignInFailed $failed) {
            $this->budgets->settle($email, true, $reservedAt);

            throw new CustomerSignInRefused($failed->reason, $failed->accountId);
        }
        $this->budgets->settle($email, false, $reservedAt);

        // "Stay signed in" (R-31-20): the badge is enabled here and nowhere else, so only the body member decides.
        $badge = new RememberMeBadge();
        $request->attributes->set(self::REMEMBER, $remember ? $badge->enable() : $badge);

        return new SelfValidatingPassport(new UserBadge($account->id, static fn (): CustomerUser => CustomerUser::of($account)), $remember ? [$badge] : []);
    }

    public function onAuthenticationSuccess(Request $request, TokenInterface $token, string $firewallName): JsonResponse
    {
        $identity = $token->getUser();
        $lock = $this->locks->createLock($identity instanceof CustomerUser ? CustomerSignIn::lockKey($identity->customerId) : 'customer-' . $token->getUserIdentifier());
        $lock->acquire(true);

        try {
            $account = $this->accounts->find($token->getUserIdentifier());

            // A change between the password check and this point (trash, deactivation, a new security version) wins.
            if (!$account instanceof CustomerAccount || !$identity instanceof CustomerUser || !$identity->isEqualTo(CustomerUser::of($account))) {
                $this->tokenStorage->setToken(null);
                // Symfony still announces a successful sign-in after this callback, which would issue the cookie.
                $this->remembered($request)->disable();
                $this->rememberMe->clearRememberMeCookie();

                return $this->onAuthenticationFailure($request, new CustomerSignInRefused('inactive', $token->getUserIdentifier()));
            }
            // Every sign-in starts empty, also for the same person. The session is opened first: a browser without a
            // cookie has none yet, and clearing a session that PHP has not started leaves it without an id, so the
            // answer would carry no cookie and no row would be written.
            $session = $request->getSession();
            $session->start();
            // The device of a session this browser had before goes with that session.
            $this->device->end();
            $session->invalidate();

            // A remembered sign-in this browser still carries ends with the sign-in, whoever it was for: its row goes
            // and its cookie is cleared. With "stay signed in" Symfony issues the new cookie after this callback.
            $this->rememberMe->clearRememberMeCookie();
            // The device exists before the cookie is issued: the remembered token is stored on its row.
            $this->device->start($account->id, $account->securityVersion);
            $this->securityLogger->info('Customer sign-in succeeded.', ['event' => 'customer_login', 'result' => 'success', 'accountId' => $account->id]);

            return new JsonResponse(CustomerSessionState::of($account)->body(), Response::HTTP_OK, ['Cache-Control' => 'no-store']);
        } finally {
            $lock->release();
        }
    }

    public function onAuthenticationFailure(Request $request, AuthenticationException $exception): JsonResponse
    {
        $refused = $exception instanceof CustomerSignInRefused ? $exception : new CustomerSignInRefused('unexpected');
        $this->securityLogger->info('Customer sign-in refused.', ['event' => 'customer_login', 'result' => 'failure', 'reason' => $refused->reason, 'accountId' => $refused->accountId ?? 'unknown']);

        return $this->unauthorized('The sign-in was refused.', 'invalid_credentials');
    }

    /** No valid customer session on a route that needs one: 401 without data (R-31-22). */
    public function start(Request $request, ?AuthenticationException $authException = null): JsonResponse
    {
        return $this->unauthorized('Authentication is required for this resource.');
    }

    private function remembered(Request $request): RememberMeBadge
    {
        $badge = $request->attributes->get(self::REMEMBER);

        return $badge instanceof RememberMeBadge ? $badge : new RememberMeBadge();
    }

    private function unauthorized(string $detail, ?string $code = null): JsonResponse
    {
        $problem = ['type' => 'about:blank', 'title' => 'Unauthorized', 'status' => Response::HTTP_UNAUTHORIZED, 'detail' => $detail] + (null === $code ? [] : ['code' => $code]);

        return new JsonResponse($problem, Response::HTTP_UNAUTHORIZED, ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'no-store']);
    }

}
