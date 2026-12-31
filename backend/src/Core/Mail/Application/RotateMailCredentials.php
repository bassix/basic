<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\Clock;

/** Authenticates every box before deciding whether it already uses the current key. */
final readonly class RotateMailCredentials
{
    public function __construct(private MailAccounts $accounts, private MailCredentialVault $currentVault, private MailCredentialVaultFactory $vaults, private Clock $clock)
    {
    }

    /** Returns false when no account is configured; either both credentials commit or the caller can retry. */
    public function run(string $previousKey): bool
    {
        $oldVault = $this->vaults->fromKey($previousKey);
        $account = $this->accounts->current();

        if (!$account instanceof \App\Core\Mail\Domain\MailAccount) {
            return false;
        }
        $values = $account->ciphertexts();

        foreach ($values as $protocol => $ciphertext) {
            if (null === $ciphertext) {
                continue;
            }

            try {
                $this->currentVault->open($ciphertext);
            } catch (\InvalidArgumentException) {
                $values[$protocol] = $this->currentVault->seal($oldVault->open($ciphertext));
            }
        }
        $account->rotateCiphertexts($values['smtp'], $values['imap'], $this->clock->now());
        $this->accounts->rotate($account);

        return true;
    }
}
