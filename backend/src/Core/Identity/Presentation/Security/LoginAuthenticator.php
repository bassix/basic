<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\Account;
use App\Core\Identity\Application\FindAccount;
use App\Core\Identity\Application\LoginBudgets;
use App\Core\Identity\Application\PendingEmailChange;
use App\Core\Identity\Application\SignIn;
use App\Core\Identity\Application\SignInFailed;
use App\Core\Identity\Presentation\Api\Resource\Me;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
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

/**
 * `POST /api/login` with `{ email, password, hp, ts0, ts, nonce, sig }` (R-32-10). The order is fixed: honeypot, form
 * token of purpose `login` (admin) or `account-login` (website) (no minimum time, so password managers may submit at once), the sign-in limits (`LoginBudgets`:
 * 429 `rate_limited` with `Retry-After`, 503 `store_unavailable`), then the credentials. A filled
 * honeypot, a malformed body field, an unknown address, a wrong password and a `pending` or `deactivated` account all
 * end in the same 401 without a session (R-95-15); a missing or invalid token is a 422 with the token's problem code.
 * Success revokes the previous device and clears all session state before establishing the new identity.
 * It answers 200 with the body of `GET /api/me` and a new session id; the old session row is destroyed.
 */
final class LoginAuthenticator extends AbstractAuthenticator implements AuthenticationEntryPointInterface
{
    private const int MAX_BODY_BYTES = 4096;

    public function __construct(
        private readonly DeviceSession $devices,
        private readonly StaffRememberMe $rememberMe,
        private readonly FormTokens $tokens,
        private readonly ModuleGate $modules,
        private readonly PendingEmailChange $pending,
        private readonly SignIn $signIn,
        private readonly FindAccount $accounts,
        private readonly LoginBudgets $budgets,
        #[\Symfony\Component\DependencyInjection\Attribute\Autowire(service: 'app.account_login.budgets')]
        private readonly LoginBudgets $accountBudgets,
        private readonly LoggerInterface $securityLogger,
        private readonly LockFactory $locks,
        private readonly TokenStorageInterface $tokenStorage,
        #[\Symfony\Component\DependencyInjection\Attribute\Autowire('%app.content_model%')]
        private readonly string $contentModel = 'v3',
    ) {
    }

    public function supports(Request $request): bool
    {
        return '/api/login' === $request->getPathInfo() && $request->isMethod('POST');
    }

    public function authenticate(Request $request): SelfValidatingPassport
    {
        $payload = (array) JsonBody::objectOrList($request, self::MAX_BODY_BYTES);
        $submission = Submission::fromRequest($request, FormTokens::LOGIN, $payload);

        if ('' !== $submission->honeypot) {
            throw new SignInRefused('honeypot');
        }

        if (!$submission->token instanceof FormToken) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $entry = $this->entry($submission->token);

        $budgets = FormTokens::ACCOUNT_LOGIN === $entry ? $this->accountBudgets : $this->budgets;
        $request->attributes->set('_login_entry', $entry);

        $email = $payload['email'] ?? null;
        $password = $payload['password'] ?? null;

        if (!\is_string($email) || !\is_string($password)) {
            throw new SignInRefused('invalid_input');
        }

        $remember = $payload['remember'] ?? false;

        if (!\is_bool($remember)) {
            throw new SignInRefused('invalid_input');
        }

        $reservedAt = $budgets->admit($email, $submission->client);

        try {
            $account = ($this->signIn)($email, $password, FormTokens::LOGIN === $entry ? 'admin.access' : 'account.access');
        } catch (SignInFailed $failed) {
            $budgets->settle($email, true, $reservedAt);

            throw new SignInRefused($failed->reason, $failed->userId);
        }
        $budgets->settle($email, false, $reservedAt);

        $request->attributes->set('_staff_remember', $remember);
        $badge = new RememberMeBadge();
        $badges = $remember ? [$badge->enable()] : [];
        $request->attributes->set('_login_remember_badge', $badge);

        return new SelfValidatingPassport(new UserBadge($account->id, static fn (): StaffUser => StaffUser::of($account)), $badges);
    }

    public function onAuthenticationSuccess(Request $request, TokenInterface $token, string $firewallName): JsonResponse
    {
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($token->getUserIdentifier()));
        $lock->acquire(true);

        try {
            return $this->successfulSignIn($request, $token);
        } catch (SignInRefused $refused) {
            $this->tokenStorage->setToken(null);
            $badge = $request->attributes->get('_login_remember_badge');

            if ($badge instanceof RememberMeBadge) {
                // Symfony still dispatches LoginSuccessEvent after this callback returns a refusal.
                $badge->disable();
            }
            $this->rememberMe->clearRememberMeCookie();

            return $this->onAuthenticationFailure($request, $refused);
        } finally {
            $lock->release();
        }
    }

    public function onAuthenticationFailure(Request $request, AuthenticationException $exception): JsonResponse
    {
        $refused = $exception instanceof SignInRefused ? $exception : new SignInRefused('unexpected');
        $this->securityLogger->info(
            'Account sign-in refused.',
            [
                'event'  => 'login',
                'entry'  => $request->attributes->get('_login_entry'),
                'result' => 'failure',
                'reason' => $refused->reason,
                'userId' => $refused->userId ?? 'unknown',
            ]
        );

        return $this->unauthorized('The sign-in was refused.', 'invalid_credentials');
    }

    /** Anonymous access to a staff resource: 401 without data. */
    public function start(Request $request, ?AuthenticationException $authException = null): JsonResponse
    {
        if ($request->isMethod('POST') && '/api/admin/media' === rawurldecode($request->getPathInfo())) {
            return new JsonResponse([
                'type'   => 'about:blank',
                'title'  => 'Forbidden',
                'status' => 403,
                'detail' => 'Access to this resource is not allowed.',
            ], 403, ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'no-store']);
        }

        return $this->unauthorized('Authentication is required for this resource.');
    }

    private function successfulSignIn(Request $request, TokenInterface $token): JsonResponse
    {
        $account = ($this->accounts)($token->getUserIdentifier());
        $identity = $token->getUser();

        if (!$account instanceof Account || !$identity instanceof StaffUser) {
            throw new SignInRefused('inactive', $token->getUserIdentifier());
        }
        $customerEntry = FormTokens::ACCOUNT_LOGIN === $request->attributes->get('_login_entry');
        $action = $customerEntry ? 'account.access' : 'admin.access';
        $current = $account->active && $account->securityVersion === $identity->securityVersion
            && $account->profiles === $identity->getRoles()
            && $account->allowsEntry($action);

        if (!$current) {
            throw new SignInRefused('inactive', $account->id);
        }
        // Every login starts empty, including build-out attributes and CSRF state, also for the same person.
        $this->devices->revoke($request);
        $request->getSession()->invalidate();
        $request->getSession()->set(
            SessionEntry::KEY,
            FormTokens::ACCOUNT_LOGIN === $request->attributes->get('_login_entry') ? 'account' : 'admin',
        );

        if (false === $request->attributes->get('_staff_remember')) {
            $this->rememberMe->clearRememberMeCookie();
        }
        $this->devices->start($request, $identity);
        $this->securityLogger->info(
            'Account sign-in succeeded.',
            [
                'event'  => 'login',
                'entry'  => $request->attributes->get('_login_entry'),
                'result' => 'success',
                'userId' => $account->id,
            ]
        );

        $me = Me::of($account, $this->modules->activeIds(), pending: ($this->pending)($account));

        $body = 'v4' === $this->contentModel ? [...get_object_vars($me), 'contentModel' => 'v4'] : $me;

        return new JsonResponse($body, Response::HTTP_OK, ['Cache-Control' => 'no-store']);
    }

    private function unauthorized(string $detail, ?string $code = null): JsonResponse
    {
        $problem = ['type' => 'about:blank', 'title' => 'Unauthorized', 'status' => Response::HTTP_UNAUTHORIZED, 'detail' => $detail] + (null === $code ? [] : ['code' => $code]);

        return new JsonResponse($problem, Response::HTTP_UNAUTHORIZED, ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'no-store']);
    }

    /** The signature identifies the entry; no unsigned request member can choose it. */
    private function entry(FormToken $token): string
    {
        try {
            $this->tokens->verify(FormTokens::LOGIN, $token);

            return FormTokens::LOGIN;
        } catch (Rejected $refusal) {
            if (Rejection::TokenInvalid !== $refusal->reason) {
                throw $refusal;
            }
        }
        $this->tokens->verify(FormTokens::ACCOUNT_LOGIN, $token);

        return FormTokens::ACCOUNT_LOGIN;
    }

}
