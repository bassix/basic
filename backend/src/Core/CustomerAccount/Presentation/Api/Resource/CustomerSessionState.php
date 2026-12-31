<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Presentation\Api\CustomerSessionProvider;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * Who is signed in to the customer area, for the account entry of the website (plan 31, R-31-26): the session cookie
 * is `HttpOnly`. Public and without an action: the route lies in the customer firewall so an existing session is
 * readable and revoked like everywhere else, but no access rule and no action guard it, and no session is started. It
 * names the person and nothing else. A staff session never signs anybody in here.
 */
#[ApiResource(shortName: 'CustomerSession', operations: [
    new Get(
        uriTemplate: '/customer/session',
        stateless: false,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            summary: 'Tells whether a customer account is signed in.',
            description: 'Always 200 and never stored. A visitor gets only `authenticated: false`; no session is started and no ' .
                'cookie is set. A valid customer session gets `authenticated: true` with `displayName` (null while the ' .
                'customer has no name). A raised security version, a deactivation or a customer in the trash ends the ' .
                'session at this request as at any other, so it answers `authenticated: false`. A staff session is not ' .
                'read here.'
        ),
        errors: [],
        provider: CustomerSessionProvider::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
])]
final readonly class CustomerSessionState
{
    public function __construct(
        #[ApiProperty(required: true)]
        public bool $authenticated,
        #[ApiProperty(description: 'Only with `authenticated: true`; null while the customer has no name.', openapiContext: ['type' => ['string', 'null']])]
        public ?string $displayName = null,
    ) {
    }

    public static function of(?CustomerAccount $account): self
    {
        return $account instanceof CustomerAccount && $account->active ? new self(true, $account->displayName) : new self(false);
    }

    /** @return array{authenticated: true, displayName: ?string}|array{authenticated: false} a visitor gets no `displayName` at all */
    public function body(): array
    {
        return $this->authenticated ? ['authenticated' => true, 'displayName' => $this->displayName] : ['authenticated' => false];
    }
}
