<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\ConfirmRegistration;
use App\Core\Identity\Application\RegisterAccount;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;

/** @implements ProcessorInterface<mixed, null> */
final readonly class RegistrationProcessor implements ProcessorInterface
{
    public function __construct(private FormTokens $tokens, private RegisterAccount $register, private ConfirmRegistration $confirmation)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new \LogicException('A registration operation needs a request.');
        }
        $body = JsonBody::object($context['request'] ?? null);
        $register = 'account_register' === $operation->getName();
        $check = 'account_confirm_check' === $operation->getName();
        $form = $register ? FormTokens::REGISTER : FormTokens::CONFIRM;
        $submission = Submission::fromRequest($request, $form, $body);

        if ('' !== $submission->honeypot) {
            return null;
        }

        if (!$submission->token instanceof FormToken) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $this->tokens->verify($form, $submission->token);

        $fields = $register ? ['email', 'name', 'locale'] : ($check ? ['token'] : ['token', 'password']);
        $allowed = [...$fields, 'hp', 'ts0', 'ts', 'nonce', 'sig'];

        if ([] !== array_diff(array_keys($body), $allowed)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if ($register) {
            ($this->register)($submission->client, $body);
        } else {
            ($this->confirmation)($submission->client, $body['token'] ?? null, $body['password'] ?? null, $check);
        }

        return null;
    }
}
