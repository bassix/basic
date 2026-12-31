<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\MailAddressCheck;
use App\Core\Shared\Application\OperatorMailCheck;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\TableNotFoundException;

final readonly class CheckOperatorMail implements OperatorMailCheck
{
    public function __construct(private SiteRepository $site, private Connection $connection)
    {
    }

    public function inspect(MailAddressCheck $check, bool $allowUnseeded): void
    {
        // Opening a new SQLite file would change what backup --if-database-exists sees.
        if ($allowUnseeded) {
            $path = $this->connection->getParams()['path'] ?? null;

            if (null !== $path && !file_exists($path) && !is_link($path) && is_readable(\dirname($path)) && is_executable(\dirname($path))) {
                return;
            }
        }

        try {
            $operator = $this->site->operator();
        } catch (TableNotFoundException $exception) {
            if (!$allowUnseeded) {
                throw $exception;
            }

            return;
        }

        if ($allowUnseeded && !$operator instanceof Operator) {
            return;
        }

        $check->recipients('contactRecipients', $operator->contactRecipients ?? []);
        $check->recipients('systemRecipients', $operator->systemRecipients ?? []);
        $check->recipients('moderationRecipients', $operator->moderationRecipients ?? []);
        $check->inspect('fromAddress', [$operator->fromAddress ?? '']);
        $check->inspect('bounceAddress', [$operator->bounceAddress ?? '']);
        $check->inspect('publicReplyAddress', [$operator->publicReplyAddress ?? '']);
    }
}
