<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Put;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Mail\Presentation\Api\MailAccountAdminState;

#[ApiResource(shortName: 'MailAccountAdmin', operations: [
    new Get(uriTemplate: '/admin/mail-account', defaults: ['_action' => 'mail.accounts.read'], stateless: false, openapi: new Operation(responses: ['200' => new Response('Stored SMTP and IMAP passwords are included only for mail.accounts.write on the detail GET. Use ?view=status for metadata only. Responses are no-store.')], summary: 'Read the configured mail account.'), normalizationContext: ['skip_null_values' => false], provider: MailAccountAdminState::class),
    new Put(uriTemplate: '/admin/mail-account', defaults: ['_action' => 'mail.accounts.write', '_fresh_password' => true], stateless: false, openapi: new Operation(responses: ['200' => new Response('Stored account.'), '400' => new Response('Invalid JSON object.'), '409' => new Response('Version conflict; reload the account.'), '413' => new Response('Request body too large.'), '422' => new Response('Validation failed; no changes stored.')], summary: 'Create or replace the mail account.', description: 'Missing or null password properties preserve the stored credential; an empty string clears it. Transport fields invalidate that protocol verification. Display fields do not.', requestBody: new RequestBody('The complete account with optimistic version.', new \ArrayObject(['application/json' => ['schema' => self::WRITE_SCHEMA]]), true)), normalizationContext: ['skip_null_values' => false], read: false, deserialize: false, validate: false, processor: MailAccountAdminState::class),
])]
final readonly class MailAccountAdmin
{
    private const array TRANSPORT_INPUT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['host', 'port', 'encryption', 'username'], 'properties' => ['host' => ['type' => 'string', 'maxLength' => 253], 'port' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 65535], 'encryption' => ['type' => 'string', 'enum' => ['none', 'starttls', 'tls']], 'username' => ['type' => 'string', 'maxLength' => 254], 'password' => ['type' => ['string', 'null'], 'maxLength' => 4096]]];
    private const array WRITE_SCHEMA = ['type' => 'object', 'additionalProperties' => false, 'required' => ['version', 'label', 'fromName', 'smtp', 'imap'], 'properties' => ['version' => ['type' => 'integer', 'minimum' => 0], 'label' => ['type' => 'string', 'minLength' => 1, 'maxLength' => 100], 'fromName' => ['type' => 'string', 'maxLength' => 200], 'replyMode' => ['type' => 'string', 'enum' => ['allowed', 'closed']], 'copyMode' => ['type' => 'string', 'enum' => ['none', 'provider', 'imap']], 'sentFolder' => ['type' => 'string', 'maxLength' => 255], 'paused' => ['type' => 'boolean'], 'signature' => ['type' => 'object'], 'smtp' => self::TRANSPORT_INPUT, 'imap' => self::TRANSPORT_INPUT]];

    /**
     * @param array<string,mixed>                                              $smtp
     * @param array<string,mixed>                                              $imap
     * @param array{mode:string,route:string,newsletterBlockedReason?:?string} $runtime
     */
    public function __construct(
        #[ApiProperty]
        public string $id,
        #[ApiProperty]
        public int $version,
        #[ApiProperty]
        public string $label,
        #[ApiProperty]
        public string $fromName,
        public string $replyMode,
        public string $copyMode,
        public string $sentFolder,
        public bool $paused,
        /** @var array<string,string> */
        public array $signature,
        #[ApiProperty(openapiContext: ['type' => 'object', 'properties' => ['host' => ['type' => 'string'], 'port' => ['type' => 'integer'], 'encryption' => ['type' => 'string', 'enum' => ['none', 'starttls', 'tls']], 'username' => ['type' => 'string'], 'hasPassword' => ['type' => 'boolean'], 'password' => ['type' => ['string', 'null'], 'readOnly' => true, 'description' => 'Detail only. Null if the stored password cannot be opened.'], 'verified' => ['type' => 'boolean'], 'activated' => ['type' => 'boolean']]])]
        public array $smtp,
        #[ApiProperty(openapiContext: ['type' => 'object', 'properties' => ['host' => ['type' => 'string'], 'port' => ['type' => 'integer'], 'encryption' => ['type' => 'string', 'enum' => ['none', 'starttls', 'tls']], 'username' => ['type' => 'string'], 'hasPassword' => ['type' => 'boolean'], 'password' => ['type' => ['string', 'null'], 'readOnly' => true, 'description' => 'Detail only. Null if the stored password cannot be opened.'], 'verified' => ['type' => 'boolean']]])]
        public array $imap,
        #[ApiProperty(openapiContext: ['type' => 'object', 'required' => ['mode', 'route'], 'properties' => ['mode' => ['type' => 'string', 'enum' => ['prod', 'staging', 'dev', 'minimal', 'e2e']], 'route' => ['type' => 'string', 'enum' => ['account', 'environment-bootstrap', 'sink']], 'newsletterBlockedReason' => ['type' => ['string', 'null'], 'enum' => ['module_off', 'no_account', 'communication_paused', 'newsletter_held', null]]]])]
        public array $runtime,
    ) {
    }
}
