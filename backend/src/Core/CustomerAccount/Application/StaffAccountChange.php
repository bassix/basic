<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;

/**
 * What every staff action on a customer account has in common (plan 31, 6.3, R-31-138): the path names the customer and the
 * person, the body the version staff looked at. A customer in the trash is unknown and so is a person of another customer,
 * an older version is refused before the state is judged, and the security log names the event, the actor, the customer
 * and the person by their ids, never an address or a name.
 */
final class StaffAccountChange
{
    /**
     * @param array<array-key, mixed> $body `version` and nothing else
     *
     * @throws Rejected 422
     */
    public static function version(array $body): int
    {
        if ([] !== array_diff(array_keys($body), ['version'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $version = $body['version'] ?? null;

        return \is_int($version) && $version >= 1 ? $version : throw new Rejected(Rejection::Validation, violations: [['field' => 'version', 'code' => 'invalid']]);
    }

    /**
     * The person staff may act on, read under the lock of the customer.
     *
     * @throws UnknownHolder
     * @throws Rejected      409 `version_conflict`
     */
    public static function live(?AccountHolder $holder, CustomerId $customer, int $version): AccountHolder
    {
        if (!$holder instanceof AccountHolder || $holder->trashed || !$holder->belongsTo($customer)) {
            throw new UnknownHolder();
        }

        return $holder->revision === $version ? $holder : throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $holder->revision]);
    }

    /**
     * @param ?CustomerId                                 $customer null for a customer who does not exist yet
     * @param ?PersonId                                   $person   null for one who does not exist yet and for every person of the customer
     * @param \Closure(): array{id: string, version: int} $work
     *
     * @return array{id: string, version: int}
     */
    public static function logged(LoggerInterface $securityLogger, string $event, string $actor, ?CustomerId $customer, ?PersonId $person, \Closure $work): array
    {
        $who = $person instanceof PersonId ? ['personId' => $person->value] : [];

        try {
            $result = $work();
        } catch (Rejected $refusal) {
            $securityLogger->info('Customer account change refused.', ['event' => $event, 'result' => 'failure', 'reason' => $refusal->reason->value, 'actorId' => $actor, 'customerId' => $customer->value ?? 'none'] + $who);

            throw $refusal;
        }
        $securityLogger->info('Customer account changed.', ['event' => $event, 'result' => 'success', 'actorId' => $actor, 'customerId' => $result['id']] + $who);

        return $result;
    }
}
