<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use App\Core\Identity\Application\Account;
use App\Core\Identity\Presentation\Api\SessionStateProvider;

/**
 * Who is signed in, for the account entry of the website (R-32-14, R-32-15): the session cookie is `HttpOnly` and
 * `GET /api/me` answers 401 to every visitor. Public and without an action: the route lies in the staff firewall so the
 * session is readable and revoked like everywhere else, but no access_control rule and no action guard it. It names the
 * person and nothing else, never profiles or permissions; SessionStateNormalizer writes the two answers.
 */
#[ApiResource(shortName: 'Session', operations: [
    new Get(
        uriTemplate: '/session',
        stateless: false,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            summary: 'Tells whether an account session is signed in.',
            description: 'Always 200 and never stored. A visitor gets only `authenticated: false`; no session is started and no ' .
                'cookie is set. A valid session gets `authenticated: true` with `displayName` (null until the person sets ' .
                'one). A raised security version or a deactivation ends the session at this request as at any other, so ' .
                'it answers `authenticated: false`. An account without effective actions also gets that answer, ' .
                'without ending its session; restoring the module restores the entry.'
        ),
        errors: [],
        provider: SessionStateProvider::class,
    ),
])]
final readonly class SessionState
{
    public function __construct(
        #[ApiProperty(required: true)]
        public bool $authenticated,
        #[ApiProperty(description: 'Only with `authenticated: true`; null until the person sets a display name.', openapiContext: ['type' => ['string', 'null']])]
        public ?string $displayName = null,
    ) {
    }

    public static function of(?Account $account): self
    {
        return $account instanceof Account && [] !== $account->permissions ? new self(
            true,
            '' === $account->displayName ? null : $account->displayName
        ) : new self(false);
    }
}
