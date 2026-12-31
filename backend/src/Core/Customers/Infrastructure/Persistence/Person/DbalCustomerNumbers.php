<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Shared\Application\ActingStaff;
use App\Core\Shared\Application\CustomerNumbers;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\ParameterType;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Lock\LockFactory;

final readonly class DbalCustomerNumbers implements CustomerNumbers
{
    public function __construct(private Connection $db, private LockFactory $locks, private ActingStaff $staff)
    {
    }

    public function legacy(string $id): string
    {
        return $this->issued('legacy', $id);
    }

    public function correct(string $actor, bool $legacy, string $id, array $body): void
    {
        $version = $body['version'] ?? null;
        $number = $body['customerNumber'] ?? null;

        if ([] !== array_diff(array_keys($body), ['version', 'customerNumber']) || !is_int($version) || $version < 1) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'version', 'code' => 'invalid']]);
        }

        if (!is_string($number) || 1 !== preg_match('/\A[A-Za-z0-9-]{1,20}\z/', $number)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'customerNumber', 'code' => 'invalid']]);
        }
        $number = strtoupper($number);
        $origin = $legacy ? 'legacy' : 'record';

        $lock = $this->locks->createLock(($legacy ? 'user-' : 'customer-') . $id);
        $lock->acquire(true);

        try {
            $this->staff->assertStillMay('customers.write');
            $this->db->transactional(function () use ($legacy, $actor, $id, $origin, $number, $version): void {
                $sql = $legacy
                    ? "UPDATE app_user SET version = version + 1 WHERE id = ? AND version = ? AND status <> 'trash' AND CONCAT('', profiles) LIKE '%\"ROLE_CUSTOMER\"%'"
                    : "UPDATE customer SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND revision = ? AND status = 'active'";

                if (1 !== $this->db->executeStatement($sql, [$id, $version], [ParameterType::STRING, ParameterType::INTEGER])) {
                    $current = $this->db->fetchOne($legacy ? "SELECT version FROM app_user WHERE id = ? AND status <> 'trash'" : "SELECT revision FROM customer WHERE id = ? AND status = 'active'", [$id], [ParameterType::STRING]);

                    if (false === $current) {
                        throw new NotFoundHttpException();
                    }

                    throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => (int) $current]);
                }
                // Follow the same owner then counter order as automatic allocation.
                $this->db->executeStatement('UPDATE customer_number_counter SET last_value = last_value WHERE singleton = 1');
                $old = $this->issued($origin, $id);
                $this->db->executeStatement('UPDATE customer_number SET origin = NULL, owner_id = NULL WHERE issued = ?', [$old], [ParameterType::STRING]);
                $this->db->insert('customer_number', ['issued' => $number, 'origin' => $origin, 'owner_id' => $id], array_fill(0, 3, ParameterType::STRING));
                $this->db->executeStatement('INSERT INTO customer_number_change (previous_number, next_number, origin, owner_id, actor_id, changed_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)', [$old, $number, $origin, $id, $actor], array_fill(0, 5, ParameterType::STRING));
            });
        } catch (UniqueConstraintViolationException $duplicate) {
            throw new Rejected(Rejection::StateConflict, previous: $duplicate, violations: [['field' => 'customerNumber', 'code' => 'duplicate']]);
        } finally {
            $lock->release();
        }
    }

    private function issued(string $origin, string $id): string
    {
        $value = $this->db->fetchOne('SELECT issued FROM customer_number WHERE origin = ? AND owner_id = ?', [$origin, $id], [ParameterType::STRING, ParameterType::STRING]);

        return is_string($value) ? $value : throw new NotFoundHttpException();
    }
}
