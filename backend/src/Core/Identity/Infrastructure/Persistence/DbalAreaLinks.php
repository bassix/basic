<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\AreaLinks;
use App\Core\Identity\Application\Area\AreaResets;
use App\Core\Identity\Domain\LinkPurpose;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/**
 * The links of one area in `invitation` (plan 31, R-31-35). Where all links end (R-31-102), `AreaResets` ends its own. The
 * entry and the account table come from the wiring. The entry stands in every statement, and a link is found only when
 * its account is a row of that table: a link of the staff area, and a link of an account of today in `app_user` that
 * carries the same entry, is never found or used here, whatever its hash.
 */
final readonly class DbalAreaLinks implements AreaLinks
{
    private const string SELECT = 'SELECT id, user_id, purpose, new_email, security_version, expires_at, accepted_at, revoked_at, token_hash, created_at FROM invitation';

    private string $owned;

    public function __construct(private Connection $db, private AreaResets $resets, private string $entry, string $accountTable)
    {
        if (1 !== preg_match('/^[a-z_]+$/D', $accountTable)) {
            throw new \InvalidArgumentException('The account table is a plain table name.');
        }
        $this->owned = ' AND EXISTS (SELECT 1 FROM ' . $accountTable . ' a WHERE a.id = invitation.user_id)';
    }

    public function replace(
        string $id,
        string $accountId,
        LinkPurpose $purpose,
        ?string $newEmail,
        string $tokenHash,
        int $securityVersion,
        \DateTimeImmutable $expiresAt,
        \DateTimeImmutable $now,
    ): void {
        $this->revoke($accountId, $purpose, $now);
        $this->db->insert('invitation', [
            'id'               => $id,
            'user_id'          => $accountId,
            'purpose'          => $purpose->value,
            'new_email'        => $newEmail,
            'entry'            => $this->entry,
            'token_hash'       => $tokenHash,
            'expires_at'       => $expiresAt,
            'created_by'       => null,
            'security_version' => $securityVersion,
            'created_at'       => $now,
        ], ['expires_at' => Types::DATETIME_IMMUTABLE, 'security_version' => Types::INTEGER, 'created_at' => Types::DATETIME_IMMUTABLE]);
    }

    public function byHash(LinkPurpose $purpose, string $tokenHash): ?AreaLink
    {
        $row = $this->db->fetchAssociative(self::SELECT . ' WHERE token_hash = ? AND entry = ? AND purpose = ?' . $this->owned, [$tokenHash, $this->entry, $purpose->value]);

        return false === $row ? null : $this->of($row);
    }

    public function byId(string $id): ?AreaLink
    {
        $row = $this->db->fetchAssociative(self::SELECT . ' WHERE id = ? AND entry = ?' . $this->owned, [$id, $this->entry]);

        return false === $row ? null : $this->of($row);
    }

    public function consume(string $id, \DateTimeImmutable $now): bool
    {
        return 1 === $this->db->executeStatement(
            'UPDATE invitation SET accepted_at = ? WHERE id = ? AND entry = ? AND accepted_at IS NULL AND revoked_at IS NULL',
            [$now, $id, $this->entry],
            [Types::DATETIME_IMMUTABLE, Types::STRING, Types::STRING],
        );
    }

    public function revoke(string $accountId, LinkPurpose $purpose, \DateTimeImmutable $now): void
    {
        $this->db->executeStatement(
            'UPDATE invitation SET revoked_at = ? WHERE user_id = ? AND entry = ? AND purpose = ? AND accepted_at IS NULL AND revoked_at IS NULL',
            [$now, $accountId, $this->entry, $purpose->value],
            [Types::DATETIME_IMMUTABLE, Types::STRING, Types::STRING, Types::STRING],
        );
    }

    public function newest(LinkPurpose $purpose, array $accountIds): array
    {
        if ([] === $accountIds) {
            return [];
        }
        $newest = [];

        // Two links of one second are told apart by their ids, which count up (UUID version 7).
        foreach ($this->db->fetchAllAssociative(
            self::SELECT . ' WHERE entry = ? AND purpose = ? AND user_id IN (?)' . $this->owned . ' ORDER BY created_at, id',
            [$this->entry, $purpose->value, $accountIds],
            [Types::STRING, Types::STRING, ArrayParameterType::STRING],
        ) as $row) {
            $newest[(string) $row['user_id']] = $this->of($row);
        }

        return $newest;
    }

    public function revokeAll(string $accountId, \DateTimeImmutable $now): void
    {
        $this->db->executeStatement(
            'UPDATE invitation SET revoked_at = ? WHERE user_id = ? AND entry = ? AND accepted_at IS NULL AND revoked_at IS NULL',
            [$now, $accountId, $this->entry],
            [Types::DATETIME_IMMUTABLE, Types::STRING, Types::STRING],
        );
        $this->resets->endAll($accountId, $now);
    }

    public function erase(string $accountId): void
    {
        foreach (['invitation', 'password_reset_request'] as $table) {
            $this->db->delete($table, ['user_id' => $accountId, 'entry' => $this->entry]);
        }
    }

    public function standing(string $accountId, LinkPurpose $purpose, int $securityVersion, \DateTimeImmutable $now): ?AreaLink
    {
        // `replace` leaves one open row for an account and a purpose; the order only names it should there ever be two.
        $row = $this->db->fetchAssociative(
            self::SELECT . ' WHERE user_id = ? AND entry = ? AND purpose = ? AND security_version = ?'
            . ' AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?' . $this->owned . ' ORDER BY created_at DESC, id DESC LIMIT 1',
            [$accountId, $this->entry, $purpose->value, $securityVersion, $now],
            [Types::STRING, Types::STRING, Types::STRING, Types::INTEGER, Types::DATETIME_IMMUTABLE],
        );

        return false === $row ? null : $this->of($row);
    }

    /** @param array<string, mixed> $row */
    private function of(array $row): AreaLink
    {
        $expiresAt = $this->db->convertToPHPValue($row['expires_at'], Types::DATETIME_IMMUTABLE);
        $createdAt = $this->db->convertToPHPValue($row['created_at'], Types::DATETIME_IMMUTABLE);

        return new AreaLink(
            (string) $row['id'],
            (string) $row['user_id'],
            (string) $row['purpose'],
            null === $row['new_email'] ? null : (string) $row['new_email'],
            (int) $row['security_version'],
            $expiresAt instanceof \DateTimeImmutable ? $expiresAt : throw new \LogicException('A link has an expiry.'),
            null === $row['accepted_at'] && null === $row['revoked_at'],
            (string) $row['token_hash'],
            $createdAt instanceof \DateTimeImmutable ? $createdAt : throw new \LogicException('A link has a time it was made.'),
        );
    }
}
