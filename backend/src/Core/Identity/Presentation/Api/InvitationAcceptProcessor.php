<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;

/**
 * `POST /api/invitations/accept` (R-32-31 step 6): body limits first (JsonBody), only the documented members (an
 * `email`, `profiles` or `displayName` is refused, R-32-38), then honeypot, form token of purpose `invite` without a
 * minimum time, and the use case with the redemption budget. A filled honeypot gets the neutral 410. Answers 204.
 *
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class InvitationAcceptProcessor implements ProcessorInterface
{
    private const array MEMBERS = ['token', 'password', 'hp', 'ts0', 'ts', 'nonce', 'sig'];

    public function __construct(private FormTokens $formTokens, private AcceptInvitation $accept, private LoggerInterface $securityLogger)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $body = JsonBody::object($context['request'] ?? null, members: self::MEMBERS);
        $request = $context['request'];
        \assert($request instanceof Request);
        $submission = Submission::fromRequest($request, FormTokens::INVITE, $body);

        if ('' !== $submission->honeypot) {
            $this->securityLogger->info('Invitation acceptance refused.', ['event' => 'invitation_accepted', 'result' => 'failure', 'reason' => 'honeypot', 'userId' => 'unknown']);

            throw new Rejected(Rejection::LinkInvalid);
        }

        if (!$submission->token instanceof FormToken) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $this->formTokens->verify(FormTokens::INVITE, $submission->token);
        ($this->accept)($submission->client, $body['token'] ?? null, $body['password'] ?? null);

        return null;
    }
}
