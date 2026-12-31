<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\AcceptCustomerInvitation;
use App\Core\CustomerAccount\Application\RequestCustomerReset;
use App\Core\CustomerAccount\Application\ResetCustomerPassword;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;

/**
 * The five anonymous routes that lead to a password without a sign-in (plan 31, 6.1): the request for a reset link, and
 * check and redemption of a reset link and of an invitation. The path alone says which area and which link it is
 * (R-31-34): each route knows one form purpose, and the token of another one is refused before a window is spent or
 * anything about an address or a link is read (R-31-33).
 *
 * The request has one answer, an empty 202, whatever is known of the address (R-31-56): nothing the use case finds out
 * reaches this class.
 *
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class CustomerCredentialProcessor implements ProcessorInterface
{
    public const string FORGOT = 'customer_password_forgot';

    public const string RESET_CHECK = 'customer_password_check';

    public const string RESET = 'customer_password_reset';

    public const string INVITATION_CHECK = 'customer_invitation_check';

    public const string INVITATION_ACCEPT = 'customer_invitation_accept';

    private const array FORM = ['hp', 'ts0', 'ts', 'nonce', 'sig'];

    /** @var array<string, array{string, list<string>}> form purpose and members of each route */
    private const array ROUTES = [
        self::FORGOT            => [FormTokens::ACCOUNT_FORGOT, [RequestCustomerReset::ADDRESS]],
        self::RESET_CHECK       => [FormTokens::ACCOUNT_RESET, ['token']],
        self::RESET             => [FormTokens::ACCOUNT_RESET, ['token', 'password']],
        self::INVITATION_CHECK  => [FormTokens::INVITE, ['token']],
        self::INVITATION_ACCEPT => [FormTokens::INVITE, ['token', 'password']],
    ];

    public function __construct(private RequestCustomerReset $forgot, private ResetCustomerPassword $reset, private AcceptCustomerInvitation $accept, private FormTokens $forms)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $request = $context['request'] ?? null;
        $name = (string) $operation->getName();

        if (!$request instanceof Request || !isset(self::ROUTES[$name])) {
            throw new \LogicException('An operation of this processor has a request and one of its names.');
        }
        [$purpose, $members] = self::ROUTES[$name];
        $body = JsonBody::object($context['request'] ?? null);
        $submission = Submission::fromRequest($request, $purpose, $body);

        if (self::FORGOT === $name && '' !== $submission->honeypot) {
            // A bot learns nothing: the answer of every other request, and no window is spent.
            return null;
        }

        if (!$submission->token instanceof FormToken || '' !== $submission->honeypot) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $this->forms->verify($purpose, $submission->token);

        if ([] !== array_diff(array_keys($body), $members, self::FORM)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $token = $body['token'] ?? null;
        $password = $body['password'] ?? null;

        match ($name) {
            self::FORGOT           => ($this->forgot)($submission->client, $body[RequestCustomerReset::ADDRESS] ?? null),
            self::RESET_CHECK      => $this->reset->check($submission->client, $token),
            self::RESET            => ($this->reset)($submission->client, $token, $password),
            self::INVITATION_CHECK => $this->accept->check($submission->client, $token),
            default                => ($this->accept)($submission->client, $token, $password),
        };

        return null;
    }
}
