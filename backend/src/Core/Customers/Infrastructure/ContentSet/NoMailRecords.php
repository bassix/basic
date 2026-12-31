<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\ContentSet;

use App\Core\Mail\Application\ForgetMailRecords;
use Symfony\Component\DependencyInjection\Attribute\Exclude;

/**
 * For the section that was built with the entity manager alone, as the QA volume and tests build it: it only adds
 * customers. Whatever would forget a mail there needs the container, and says so. No service: the container has the
 * real one.
 */
#[Exclude]
final readonly class NoMailRecords implements ForgetMailRecords
{
    public function finishPendingErasures(): void
    {
        throw $this->missing();
    }

    public function forgetAccount(string $accountId, bool $filesNow = true): void
    {
        throw $this->missing();
    }

    public function forgetAddressesWithoutReason(array $addresses): void
    {
        throw $this->missing();
    }

    public function forget(string $occasion, array $recordIds, bool $keepRecipient = false, bool $filesNow = true): void
    {
        throw $this->missing();
    }

    private function missing(): \LogicException
    {
        return new \LogicException('Missing mail records: the customers of a set are removed through the container only.');
    }
}
