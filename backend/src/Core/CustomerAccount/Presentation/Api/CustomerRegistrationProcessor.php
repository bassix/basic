<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\ConfirmCustomerRegistration;
use App\Core\CustomerAccount\Application\ManageRegistrations;
use App\Core\CustomerAccount\Application\RegisterCustomer;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerSignUpDetails;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;

/**
 * The three anonymous routes of a registration (plan 31, 6.1): request, link check and redemption. The form token of
 * the row comes before anything about an address or a link (R-31-33). The request has one answer, an empty 202,
 * whatever is known of the address (R-31-54): nothing the use case finds out reaches this class. Only the check of a link
 * that works says something: what the registration holds about the person.
 *
 * @implements ProcessorInterface<mixed, ?CustomerSignUpDetails>
 */
final readonly class CustomerRegistrationProcessor implements ProcessorInterface
{
    private const array FORM = ['hp', 'ts0', 'ts', 'nonce', 'sig'];

    private const array DETAILS = ['firstName', 'lastName', 'locale'];

    public function __construct(private RegisterCustomer $register, private ConfirmCustomerRegistration $confirm, private FormTokens $forms)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?CustomerSignUpDetails
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new \LogicException('A registration operation needs a request.');
        }
        $name = $operation->getName();
        $registers = 'customer_register' === $name;
        $purpose = $registers ? FormTokens::REGISTER : FormTokens::CONFIRM;
        $body = JsonBody::object($context['request'] ?? null);
        $submission = Submission::fromRequest($request, $purpose, $body);

        if ($registers && '' !== $submission->honeypot) {
            // A bot learns nothing: the answer of every other request, and no window is spent.
            return null;
        }

        if (!$submission->token instanceof FormToken || '' !== $submission->honeypot) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $this->forms->verify($purpose, $submission->token);
        $members = match ($name) {
            'customer_register'      => [ManageRegistrations::ADDRESS, ...self::DETAILS],
            'customer_confirm_check' => ['token'],
            default                  => ['token', 'password', ...self::DETAILS],
        };

        if ([] !== array_diff(array_keys($body), $members, self::FORM)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if ('customer_confirm_check' === $name) {
            return new CustomerSignUpDetails(...$this->confirm->check($submission->client, $body['token'] ?? null));
        }

        match ($name) {
            'customer_register' => ($this->register)($submission->client, $body),
            default             => ($this->confirm)($submission->client, $body['token'] ?? null, $body['password'] ?? null, array_intersect_key($body, array_flip(self::DETAILS))),
        };

        return null;
    }
}
