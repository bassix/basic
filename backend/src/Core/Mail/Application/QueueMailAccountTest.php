<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntentId;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;

final readonly class QueueMailAccountTest
{
    public function __construct(private MailAccounts $accounts, private MailDispatcher $dispatcher, private MailHistory $history, private MailTestBranding $branding, private MailTestRecipientCatalog $recipients)
    {
    }

    /** @return array{id:string,intentId:string,status:string} */
    public function queue(int $version, string $id, string $recipient): array
    {
        $account = $this->accounts->current();

        if (!$account instanceof MailAccount || $account->version() !== $version) {
            throw new MailAccountVersionConflict('The mail account changed; reload before sending a test.');
        }

        if (!$account->smtpReady()) {
            throw new \DomainException('smtp_not_ready');
        }

        if (!MailIntentId::isGiven($id) || !MailConfiguration::isAddress($recipient) || !\in_array(strtolower($recipient), array_map(strtolower(...), $this->recipients->recipients()), true)) {
            throw new \InvalidArgumentException('Invalid test-mail request.');
        }
        $branding = $this->branding->snapshot();
        $request = new NotificationRequest('mail-account-test', $id, 'admin-test', $recipient, $branding->defaultLocale, $branding, ['message' => 'This is a test message from the configured mail account.']);
        $intentId = $this->dispatcher->dispatch($request);

        return ['id' => $id, 'intentId' => $intentId, 'status' => $this->history->deliveryOf('mail-account-test', $id) ?? 'queued'];
    }

    public function status(string $id): ?string
    {
        if (!MailIntentId::isGiven($id)) {
            throw new \InvalidArgumentException('Invalid test-mail ID.');
        }

        return $this->history->deliveryOf('mail-account-test', $id);
    }
}
