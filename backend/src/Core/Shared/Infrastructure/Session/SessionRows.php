<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Session;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/**
 * The rows of one session table (`app_session`, `customer_session`), read without their handler: the rows that name
 * an id, and the rows whose time is over. A payload is searched, never deserialized. PostgreSQL returns it as a stream.
 */
final readonly class SessionRows
{
    /** Staff sessions (StaffSessionHandler). */
    public const string STAFF = 'app_session';

    /** Sessions of the customer area (CustomerSessionHandler). */
    public const string CUSTOMER = 'customer_session';

    public const array TABLES = [self::STAFF, self::CUSTOMER];

    public function __construct(private Connection $db)
    {
    }

    /** A table name is written into the statement, so it is lowercase letters and underscores and nothing else. */
    public static function table(string $name): string
    {
        if (1 !== preg_match('/^[a-z][a-z_]*$/D', $name)) {
            throw new \InvalidArgumentException('A session table is named in lowercase letters and underscores.');
        }

        return $name;
    }

    /**
     * Removes the sessions of these accounts or customers in one pass over the table, however many ids there are. A
     * row is theirs when its payload names one of the ids.
     *
     * @param list<string> $ids
     */
    public function removeNaming(string $table, array $ids): void
    {
        if ([] === $ids) {
            return;
        }
        $table = self::table($table);
        $markers = array_map(static fn (string $id): string => 's:' . \strlen($id) . ':"' . $id . '"', $ids);
        $sessions = [];

        foreach ($this->db->iterateAssociative('SELECT sess_id, sess_data FROM ' . $table) as $row) {
            $payload = $row['sess_data'];
            $bytes = \is_resource($payload) ? stream_get_contents($payload) : $payload;

            if (!\is_string($bytes)) {
                throw new \RuntimeException('A session payload cannot be read.');
            }

            foreach ($markers as $marker) {
                if (str_contains($bytes, $marker)) {
                    $sessions[] = (string) $row['sess_id'];

                    break;
                }
            }
        }

        // After the read: no row is deleted under an open cursor.
        foreach ($sessions as $session) {
            $this->db->delete($table, ['sess_id' => $session], ['sess_id' => ParameterType::STRING]);
        }
    }

    /**
     * The statement of the handler's own collection. That one runs only on requests of its area, so an area that is
     * switched off or gets no visitor would keep its expired rows. The time is the handler's, the system clock.
     */
    public function removeExpired(string $table): int
    {
        return (int) $this->db->executeStatement('DELETE FROM ' . self::table($table) . ' WHERE sess_lifetime < ?', [time()], [ParameterType::INTEGER]);
    }
}
