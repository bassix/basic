<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\IssuedLink;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationRequest;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * The mail `account-invitation` of the customer area, whoever asks for it: staff, or an invited person who registers.
 * Its record id is the id of the link, so a replaced or ended link also cancels its mail in the queue, and the state of
 * the mail is found through the link.
 */
final readonly class InvitationMail
{
    public const string OCCASION = 'account-invitation';

    public function __construct(
        private AccountMails $mails,
        private FieldSealer $sealer,
        #[Autowire(env: 'APP_PUBLIC_BASE_URL')]
        private string $publicBaseUrl,
    ) {
    }

    /** @param ?string $name the greeting; null for everybody who has not been shown what staff typed */
    public function of(IssuedLink $link, string $accountId, string $email, ?string $name, string $locale): NotificationRequest
    {
        $url = rtrim($this->publicBaseUrl, '/') . AccountRoutes::path($locale, 'invite') . '?token=' . $link->raw;

        return $this->mails->to($accountId, $email, $name, $locale, self::OCCASION, $link->id, [
            'link'      => $this->sealer->seal($url),
            'expiresAt' => $this->mails->date($link->expiresAt),
        ]);
    }
}
