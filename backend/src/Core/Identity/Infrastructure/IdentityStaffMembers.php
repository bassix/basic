<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure;

use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Application\StaffLabel;
use App\Core\Identity\Application\StaffMembers;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;

final readonly class IdentityStaffMembers implements StaffMembers
{
    public function __construct(private Users $users, private PermissionCatalog $permissions, private \Doctrine\ORM\EntityManagerInterface $em)
    {
    }

    public function hasAddress(string $address): bool
    {
        try {
            $user = $this->users->byEmail(EmailAddress::fromString($address));
        } catch (InvalidEmailAddress) {
            return false;
        }

        return $user instanceof User && array_any($user->profiles(), static fn (Profile $profile): bool => Profile::Customer !== $profile);
    }

    public function eligible(string $action): array
    {
        $eligible = array_filter($this->users->all(), fn (User $user): bool => $this->mayHandle($user, $action));

        return array_values(array_map($this->member(...), $eligible));
    }

    public function findEligible(string $id, string $action): ?StaffLabel
    {
        $user = $this->users->byId($id);

        return $user instanceof User && $this->mayHandle($user, $action) ? $this->member($user) : null;
    }

    public function labels(array $ids): array
    {
        /** @var list<User> $users */
        $users = [] === $ids ? [] : $this->em->createQuery('SELECT u FROM ' . User::class . ' u WHERE u.id IN (:ids)')->setParameter('ids', $ids)->getResult();
        $members = array_map($this->member(...), $users);

        return array_column($members, null, 'id');
    }

    public function label(string $id): ?StaffLabel
    {
        $user = $this->users->byId($id);

        return $user instanceof User ? $this->member($user) : null;
    }

    private function mayHandle(User $user, string $action): bool
    {
        return UserStatus::Active === $user->status() && in_array($action, $this->permissions->actionsFor(...$user->profiles()), true);
    }

    private function member(User $user): StaffLabel
    {
        $label = $user->displayName();

        // Without a usable name the part before the "@" names the person; the full address never leaves Identity.
        if (null === $label || str_contains($label, '@')) {
            $local = strstr($user->email()->value, '@', true);
            $label = \is_string($local) && '' !== $local ? $local : null;
        }

        return new StaffLabel($user->id, $label);
    }
}
