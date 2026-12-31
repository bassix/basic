<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\MailConfiguration;
use App\Core\Site\Domain\Operator;

/**
 * Resolves the mail routing of the operator (decision J of sprint 3): the operator's own transport addresses win, the
 * MAIL_* environment values fill only empty ones, and an empty bounce or public reply address falls back to the
 * resolved sender. Recipients come from the operator alone; a missing operator yields no routing and therefore no mail.
 */
final readonly class GetOperatorMailRouting implements MailRoutingReader
{
    public function __construct(private SiteRepository $site, private MailConfiguration $mail)
    {
    }

    public function __invoke(): ?OperatorMailRouting
    {
        $operator = $this->site->operator();

        if (!$operator instanceof Operator) {
            return null;
        }
        $pick = static fn (string $operatorValue, string $environmentValue, string $fallback): string => '' !== trim($operatorValue) ? trim($operatorValue) : ('' !== trim($environmentValue) ? trim($environmentValue) : $fallback);
        $from = $pick($operator->fromAddress, $this->mail->fromAddress, $this->mail->fromAddress);

        return new OperatorMailRouting(
            $operator->contactRecipients,
            $operator->systemRecipients,
            $operator->moderationRecipients,
            $from,
            $pick($operator->bounceAddress, $this->mail->bounceAddress, $from),
            $pick($operator->publicReplyAddress, $this->mail->publicReplyAddress, $from),
        );
    }
}
