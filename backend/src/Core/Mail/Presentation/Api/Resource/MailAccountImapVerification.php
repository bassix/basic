<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Mail\Presentation\Api\MailAccountImapVerificationState;

#[ApiResource(shortName: 'MailAccountImapVerification', operations: [
    new Post(uriTemplate: '/admin/mail-account/verify-imap', defaults: ['_action' => 'mail.accounts.write', '_fresh_password' => true], stateless: false, read: false, deserialize: false, validate: false, processor: MailAccountImapVerificationState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class MailAccountImapVerification
{
    /** @param array<string,mixed> $account
     * @param list<string> $folders
     * @param list<string> $missing
     */
    public function __construct(public array $account, public bool $verified, public array $folders, public ?string $detectedSent, public ?bool $canAppend, public ?string $errorCode, #[ApiProperty(description: 'With mail_time_limit_unavailable: what the PHP of this server lacks, as names of extensions (imap, pcntl, posix) or functions (proc_open, ...; with (PHP CLI) behind it a function of the command line PHP), or php when the command line PHP cannot be started.')] public array $missing = [])
    {
    }
}
