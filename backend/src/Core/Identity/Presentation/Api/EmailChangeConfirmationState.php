<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\ConfirmEmailChange;
use App\Core\Identity\Presentation\Security\DeviceSession;
use App\Core\Identity\Presentation\Security\StaffSessionRenewal;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/** @implements ProcessorInterface<mixed, Response|null> */
final readonly class EmailChangeConfirmationState implements ProcessorInterface
{
    public const string CHECK = '/account/email/{entry}/check';

    public const string CONFIRM = '/account/email/{entry}/confirm';

    public function __construct(
        private ConfirmEmailChange $confirm,
        private FormTokens $forms,
        private TokenStorageInterface $tokens,
        private StaffSessionRenewal $renewal,
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?Response
    {
        $request = $this->request($context);
        $body = JsonBody::object($context['request'] ?? null, members: ['token', 'hp', 'ts0', 'ts', 'nonce', 'sig']);
        $submission = Submission::fromRequest($request, FormTokens::EMAIL_CHANGE, $body);
        $form = $submission->token;

        if (!$form instanceof FormToken || '' !== ($body['hp'] ?? '')) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $this->forms->verify(FormTokens::EMAIL_CHANGE, $form);
        $entry = $this->entry($uriVariables);

        $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() : null;

        if (self::CHECK === $template) {
            return $this->checked($request, $body['token'] ?? null, $entry);
        }

        if (self::CONFIRM !== $template) {
            throw new \LogicException('Unknown email change operation.');
        }

        $current = $this->tokens->getToken()?->getUser();
        $device = $current instanceof StaffUser ? $request->getSession()->get(DeviceSession::KEY) : null;
        $change = ($this->confirm)($request->getClientIp() ?? 'unknown', $body['token'] ?? null, $entry, $current instanceof StaffUser ? $current->getUserIdentifier() : null, \is_string($device) ? $device : null);

        // A browser that is not signed in gets no session, and a session of another account goes on as it is.
        if ($current instanceof StaffUser && $current->getUserIdentifier() === $change->account->id) {
            ($this->renewal)($request, $change, 'staff', clearRememberCookie: true);
        }

        return null;
    }

    private function checked(Request $request, mixed $token, string $entry): JsonResponse
    {
        $email = $this->confirm->check($request->getClientIp() ?? 'unknown', $token, $entry);

        return new JsonResponse(['newEmail' => $email], 200, ['Cache-Control' => 'no-store']);
    }

    /** @param array<string, mixed> $context */
    private function request(array $context): Request
    {
        $request = $context['request'] ?? null;

        return $request instanceof Request ? $request : throw new \LogicException('A link operation needs a request.');
    }

    /** @param array<string, mixed> $variables */
    private function entry(array $variables): string
    {
        $entry = $variables['entry'] ?? null;

        return \is_string($entry) && \in_array($entry, ['admin', 'account'], true)
            ? $entry : throw new Rejected(Rejection::LinkInvalid);
    }
}
