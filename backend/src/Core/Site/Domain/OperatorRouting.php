<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** Internal recipients and mail transport addresses. They are never public and stay apart from the public identity. */
final readonly class OperatorRouting
{
    /**
     * @param list<string> $contactRecipients
     * @param list<string> $systemRecipients
     * @param list<string> $moderationRecipients
     */
    public function __construct(
        public array $contactRecipients,
        public array $systemRecipients,
        public string $fromAddress,
        public string $bounceAddress,
        public string $publicReplyAddress,
        public array $moderationRecipients = [],
        public ?string $dpoEmail = null,
    ) {
        $violations = OperatorValidation::values($this->fields());

        if ([] !== $violations) {
            throw new OperatorInvalid($violations);
        }
    }

    /** @return array<string, mixed> the properties of the operator that this routing holds */
    public function fields(): array
    {
        return [
            'contactRecipients' => $this->contactRecipients, 'systemRecipients' => $this->systemRecipients, 'moderationRecipients' => $this->moderationRecipients,
            'fromAddress'       => $this->fromAddress, 'bounceAddress' => $this->bounceAddress, 'publicReplyAddress' => $this->publicReplyAddress, 'dpoEmail' => $this->dpoEmail,
        ];
    }
}
