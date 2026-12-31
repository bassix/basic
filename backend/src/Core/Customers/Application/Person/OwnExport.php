<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Shared\Application\Rejected;

/**
 * The export a person downloads in the customer area (plan 31, R-31-70, R-31-130), published for it like `OwnProfile`: the
 * self projection of `ExportCustomer`. The caller passes the person and the account of the session, never one from a request,
 * and says under the lock whether that session still stands: it can end while the export waits (R-31-57, R-31-58).
 */
final readonly class OwnExport
{
    public function __construct(private ExportCustomer $export)
    {
    }

    /**
     * @param \Closure(): void $stillAllowed throws when the session has ended
     *
     * @return ?ExportSnapshot null for a person who is gone or whose customer is in the trash
     *
     * @throws Rejected 429 or 503 of the export window
     */
    public function of(PersonId $id, string $accountId, \Closure $stillAllowed): ?ExportSnapshot
    {
        try {
            return $this->export->ofPerson($id, $accountId, $stillAllowed);
        } catch (UnknownPerson) {
            return null;
        }
    }

    /**
     * Sends the export; the security log says whether it arrived whole.
     *
     * @param callable(): void $consume
     */
    public function stream(PersonId $id, string $accountId, callable $consume): void
    {
        $customer = $this->export->customerOf($id);
        $customer instanceof CustomerId ? $this->export->stream($customer, $accountId, $consume) : $consume();
    }
}
