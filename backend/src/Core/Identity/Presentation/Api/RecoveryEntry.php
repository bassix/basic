<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** Only the signed form purpose selects the entry, as in the sign-in. */
final readonly class RecoveryEntry
{
    public function __construct(private FormTokens $tokens)
    {
    }

    public function of(FormToken $token, bool $forgot): string
    {
        try {
            $this->tokens->verify($forgot ? FormTokens::FORGOT : FormTokens::RESET, $token);

            return 'admin';
        } catch (Rejected $refusal) {
            if (Rejection::TokenInvalid !== $refusal->reason) {
                throw $refusal;
            }
        }
        $this->tokens->verify($forgot ? FormTokens::ACCOUNT_FORGOT : FormTokens::ACCOUNT_RESET, $token);

        return 'account';
    }
}
