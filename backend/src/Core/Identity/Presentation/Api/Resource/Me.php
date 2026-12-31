<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Application\Account;
use App\Core\Identity\Presentation\Api\MeProvider;
use App\Core\Identity\Presentation\Api\MeUpdateProcessor;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * The signed-in account (R-32-32): `permissions` are the actions the profiles grant on the server; the admin hides
 * what is not listed, the voters stay authoritative. `displayName` is empty until the person sets one. Access control
 * (security.yaml) requires a session for `^/api/me`; the provider refuses as well without one. `PATCH` changes only
 * the display name and the language (R-32-33); `localeChosen` is true while the language was fixed in the profile, and the
 * admin follows the website's language otherwise.
 */
#[ApiResource(shortName: 'Me', operations: [new Get(
    uriTemplate: '/me',
    defaults: ['_action' => 'me.read'],
    stateless: false,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(description: 'The account of the current session. Without a valid session 401 problem JSON without data; a raised security version, a deactivation or a logout ends the session at the next request.'),
    provider: MeProvider::class,
), new Patch(
    uriTemplate: '/me',
    defaults: ['_action' => 'me.update', '_fresh_password' => false],
    stateless: false,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '200' => new Response('The account after the change; sessions stay valid.'),
            '400' => new Response('The body is not a JSON object.'),
            '401' => new Response('No valid session.'),
            '413' => new Response('The body exceeds 4 KiB; nothing is read.'),
            '409' => new Response('version_conflict: the supplied version is outdated; reload before saving.'),
            '422' => new Response('Nothing stored. `invalid_request` for any member other than `displayName`, `locale`, `localeChosen` and `version`; ' .
                '`validation` with `violations` for `displayName` (`invalid`, `too_long`), `locale` (`invalid`) or `localeChosen` (`invalid`).'),
        ],
        summary: 'Changes the own display name and language.',
        description: '`displayName`: at most 100 characters after trimming, no control characters; null or empty removes it. `locale`: en, de, pl, fr, es, nl or it; it also selects the language of mails to the account. `localeChosen`: true fixes the admin language to `locale` (the profile choice wins over the website), false lets the admin follow the website again; left out, it stays as it is.',
        requestBody: new RequestBody(content: new \ArrayObject(self::CHANGES), required: true),
    ),
    read: false,
    deserialize: false,
    validate: false,
    processor: MeUpdateProcessor::class,
)])]
final readonly class Me
{
    private const array CHANGES_SCHEMA = ['schema' => ['type' => 'object', 'additionalProperties' => false, 'properties' => [
        'version'      => ['type' => 'string', 'description' => 'The version from GET /api/me; stale versions are refused.'],
        'displayName'  => ['type' => ['string', 'null'], 'maxLength' => 100],
        'locale'       => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']],
        'localeChosen' => ['type' => 'boolean'],
    ]]];

    private const array CHANGES = ['application/merge-patch+json' => self::CHANGES_SCHEMA, 'application/json' => self::CHANGES_SCHEMA];

    /**
     * @param list<string>                                                                       $modules
     * @param list<string>                                                                       $profiles
     * @param list<string>                                                                       $permissions
     * @param list<array{id:string, position:int, label:string, page:string, permission:string}> $accountEntries
     */
    public function __construct(
        public string $id,
        public string $email,
        public string $displayName,
        public string $locale,
        #[ApiProperty(openapiContext: [
            'type'  => 'array',
            'items' => [
                'type' => 'string',
                'enum' => [
                    'ROLE_ADMIN',
                    'ROLE_EDITORIAL',
                    'ROLE_CONTACT',
                    'ROLE_CUSTOMER',
                ],
            ],
        ])]
        public array $profiles,
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'string']])]
        public array $permissions,
        public bool $localeChosen,
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'string']])]
        public array $modules,
        private string $model = 'v3',
        public string $version = '',
        public bool $emailChangePending = false,
        public array $accountEntries = [],
    ) {
    }

    #[ApiProperty(required: false, openapiContext: ['type' => ['string', 'null'], 'enum' => ['v4', null]])]
    public function getContentModel(): ?string
    {
        return 'v4' === $this->model ? 'v4' : null;
    }

    /** @param list<string> $modules */
    public static function of(Account $account, array $modules, string $model = 'v3', bool $pending = false): self
    {
        return new self(
            $account->id,
            $account->email,
            $account->displayName,
            $account->locale,
            $account->profiles,
            $account->permissions,
            $account->localeChosen,
            $modules,
            $model,
            $account->version(),
            $pending,
            ModuleRegistry::accountEntries(ModuleRegistry::all(), in_array('ROLE_CUSTOMER', $account->profiles, true) ? $modules : array_values(array_diff($modules, [ModuleRegistry::CUSTOMERS])), $account->permissions),
        );
    }
}
