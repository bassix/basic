<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\ConfirmCustomerEmailChange;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Identity\Application\Area\SessionDevice;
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

/**
 * A link for a new address counts only in a session of the account that asked for it (R-31-39). Without a customer
 * session both routes answer 401 `sign_in_required` before anything is read or spent; the use case gives the same
 * answer to a live link of another account. Then both ask for the form token of the purpose `email-change`, so a
 * bare link cannot be tried by a script that never loaded the page. The session that confirms goes on, renewed.
 *
 * Which of the two it is, the operation says, never the path of the request: the router reads `/email/%63heck` as the
 * check, and so does this class (R-31-37: a check uses nothing up).
 *
 * @implements ProcessorInterface<mixed, Response|null>
 */
final readonly class CustomerEmailChangeConfirmationProcessor implements ProcessorInterface
{
    public const string CHECK = '/customer/email/check';

    public const string CONFIRM = '/customer/email/confirm';

    public function __construct(
        private ConfirmCustomerEmailChange $confirm,
        private FormTokens $forms,
        private TokenStorageInterface $tokens,
        private CustomerSessionRenewal $renew,
        private SessionDevice $device,
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?Response
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new \LogicException('A link operation needs a request.');
        }
        $current = $this->tokens->getToken()?->getUser();

        if (!$current instanceof CustomerUser) {
            throw new Rejected(Rejection::SignInRequired);
        }
        $body = JsonBody::object($context['request'] ?? null, members: ['token', 'hp', 'ts0', 'ts', 'nonce', 'sig']);
        $form = Submission::fromRequest($request, FormTokens::EMAIL_CHANGE, $body)->token;

        if (!$form instanceof FormToken || '' !== ($body['hp'] ?? '')) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $this->forms->verify(FormTokens::EMAIL_CHANGE, $form);
        $client = $request->getClientIp() ?? 'unknown';

        $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() : null;

        if (self::CHECK === $template) {
            return new JsonResponse(['newEmail' => $this->confirm->check($client, $body['token'] ?? null, $current->id)], Response::HTTP_OK, ['Cache-Control' => 'no-store']);
        }

        if (self::CONFIRM !== $template) {
            throw new \LogicException('Only the confirm operation redeems a link.');
        }
        ($this->renew)($request, ($this->confirm)($client, $body['token'] ?? null, $current->id, $this->device->id()), false);

        return null;
    }
}
