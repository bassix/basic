<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\RequestPasswordReset;
use App\Core\Identity\Application\ResetPassword;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * `POST /api/password/forgot` and `POST /api/password/reset` (R-32-11): body limits first (JsonBody), only the
 * documented members, then honeypot, the entry-specific forgot or reset form token without a minimum time, and the use case
 * with its budgets. A filled honeypot gets a silent 202 without any work on both (R-95-10). Forgot answers 202, reset
 * 204, both without a body.
 *
 * @implements ProcessorInterface<mixed, Response|null>
 */
final readonly class PasswordRecoveryProcessor implements ProcessorInterface
{
    public const string FORGOT = 'api_password_forgot';

    private const array GUARD = ['hp', 'ts0', 'ts', 'nonce', 'sig'];

    public function __construct(
        private RequestPasswordReset $forgot,
        private ResetPassword $reset,
        private LoggerInterface $securityLogger,
        private RecoveryEntry $entries
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?Response
    {
        $forgot = self::FORGOT === $operation->getName();
        $body = JsonBody::object($context['request'] ?? null, members: [...($forgot ? ['email'] : ['token', 'password']), ...self::GUARD]);
        $request = $context['request'];
        \assert($request instanceof Request);
        $form = $forgot ? FormTokens::FORGOT : FormTokens::RESET;
        $submission = Submission::fromRequest($request, $form, $body);

        if ('' !== $submission->honeypot) {
            $this->securityLogger->info('Password recovery refused.', ['event' => $forgot ? 'password_forgot' : 'password_reset', 'result' => 'failure', 'reason' => 'honeypot', 'userId' => 'unknown']);

            return $forgot ? null : new Response(null, Response::HTTP_ACCEPTED, ['Cache-Control' => 'no-store']);
        }

        if (!$submission->token instanceof FormToken) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $entry = $this->entries->of($submission->token, $forgot);

        if ($forgot) {
            ($this->forgot)($submission->client, $body['email'] ?? null, $entry);
        } else {
            ($this->reset)($submission->client, $body['token'] ?? null, $body['password'] ?? null, $entry);
        }

        return null;
    }
}
