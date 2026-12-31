<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Shared\Application\BulkRows;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** Single and bulk requests share the same locked operation and per-row guards. */
final readonly class CustomerActions
{
    public const int BULK_LIMIT = BulkRows::LIMIT;
    public const array LOCALES = \App\Core\Identity\Domain\User::LOCALES;
    public const int NAME_MAX = \App\Core\Identity\Domain\User::DISPLAY_NAME_MAX_LENGTH;

    public function __construct(private StaffAccess $access, private StaffInvitations $invitations, private BulkRows $rows)
    {
    }

    /** @param array<array-key, mixed> $body */
    public function run(string $actor, string $id, string $action, array $body, bool $fresh = true): void
    {
        $allowed = match ($action) {
            'edit'                                               => ['version', 'displayName', 'locale'],
            'reactivate'                                         => ['version', 'notify'],
            'deactivate', 'trash', 'restore', 'delete', 'invite' => ['version'],
            default                                              => throw new Rejected(Rejection::InvalidRequest),
        };
        $version = $body['version'] ?? null;
        $notify = $body['notify'] ?? false;

        if ([] !== array_diff(array_keys($body), $allowed) || !is_int($version) || $version < 1 || !is_bool($notify)) {
            throw new Rejected(Rejection::Validation);
        }

        if ('edit' === $action && (!array_key_exists('displayName', $body) || !array_key_exists('locale', $body))) {
            throw new Rejected(Rejection::Validation);
        }
        $write = new CustomerWrite($action, $version, $fresh);

        match ($action) {
            'edit'       => $this->access->editCustomer($actor, $id, $body, $write),
            'deactivate' => $this->access->deactivate($actor, $id, $write),
            'reactivate' => $this->access->reactivate($actor, $id, $notify, $write),
            'trash'      => $this->access->trash($actor, $id, $write),
            'restore'    => $this->access->restore($actor, $id, $write),
            'delete'     => $this->access->delete($actor, $id, $write),
            'invite'     => $this->invitations->renew($actor, $id, $write),
        };
    }

    /**
     * @param array<array-key, mixed> $body
     *
     * @return list<array{id: string, status: string, code?: string}>
     */
    public function bulk(string $actor, string $action, array $body, bool $fresh = true): array
    {
        $notify = $body['notify'] ?? false;

        if (!in_array($action, ['deactivate', 'reactivate', 'trash', 'restore', 'delete'], true) || !is_bool($notify)) {
            throw new Rejected(Rejection::Validation);
        }

        if ('reactivate' === $action) {
            unset($body['notify']);
        }
        $versions = BulkRows::of($body);

        return $this->rows->run($versions, function (string $id, int $version) use ($actor, $action, $notify, $fresh): ?array {
            $input = ['version' => $version];

            if ('reactivate' === $action) {
                $input['notify'] = $notify;
            }

            try {
                $this->run($actor, $id, $action, $input, $fresh);
            } catch (UnknownAccount) {
                return ['status' => 'failed', 'code' => 'not_found'];
            }

            return null;
        });
    }
}
