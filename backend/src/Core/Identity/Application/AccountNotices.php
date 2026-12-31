<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Uid\Uuid;

/** Notices share the access change's transaction and the outgoing mail admission lock. */
final readonly class AccountNotices
{
    public function __construct(
        private StaffMails $mails,
        private MailAdmission $admission,
        private FieldSealer $sealer,
        private string $publicBaseUrl,
    ) {
    }

    public function send(User $user, string $occasion): void
    {
        $staff = array_any($user->profiles(), static fn (Profile $profile): bool => Profile::Customer !== $profile);
        $path = $staff ? '/admin/login' : AccountRoutes::path($user->locale(), 'sign-in');
        $recordId = StaffReactivationMailGuard::MAIL === $occasion
            ? StaffReactivationMailGuard::recordId($user)
            : Uuid::v5(Uuid::fromString($user->id), $occasion . '-' . $user->securityVersion())->toRfc4122();
        $mail = $this->mails->to($user, $occasion, $recordId, [
            'link' => $this->sealer->seal(rtrim($this->publicBaseUrl, '/') . $path),
        ]);

        if (!$this->admission->fits([$mail])) {
            throw new Rejected(Rejection::RateLimited, BudgetCheck::RETRY_AFTER);
        }
        $this->admission->dispatch([$mail]);
    }
}
