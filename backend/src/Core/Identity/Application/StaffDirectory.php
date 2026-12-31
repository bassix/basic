<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Mail\Application\MailHistory;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Domain\ComposedText;

/**
 * The user list of the admins (R-32-34): normal accounts with status, profiles, last sign-in and the state of their invitations; the trash is explicit.
 * Without a mail transport (empty or null:// MAILER_DSN, never in prod) an invitation carries the hint `mail_transport`:
 * no mail really leaves, whatever its delivery state says (R-32-31 step 4).
 */
final readonly class StaffDirectory
{
    public function __construct(
        private Users $users,
        private Invitations $invitations,
        private MailHistory $mails,
        private Clock $clock,
        private MailConfiguration $mail,
        private AccountPages $pages,
    ) {
    }

    /** @return list<StaffMember> normal accounts, oldest first */
    public function all(): array
    {
        return $this->find();
    }

    /**
     * The accounts whose name or address contains `$search` (case-insensitive, plain text, never a pattern), that hold
     * the profile name `$profile` and have the status `$status`; empty filters match everything, an unknown name is refused.
     * Filtering runs on the loaded
     * accounts, so no input reaches a query.
     *
     * @return list<StaffMember> oldest account first
     *
     * @throws \InvalidArgumentException for an unknown profile or status
     */
    public function find(string $search = '', string $profile = '', string $status = '', bool $includeTrash = false): array
    {
        $profile = '' === $profile ? null : (Profile::tryFrom($profile) ?? throw new \InvalidArgumentException('Unknown profile filter.'));
        $status = '' === $status ? null : (UserStatus::tryFrom($status) ?? throw new \InvalidArgumentException('Unknown status filter.'));
        $needle = mb_strtolower(ComposedText::of(trim($search)));

        return array_map($this->member(...), array_values(array_filter(
            $this->users->all(),
            static fn (User $user): bool => array_any($user->profiles(), static fn (Profile $held): bool => Profile::Customer !== $held)
                && (null === $status || $user->status() === $status)
                && ($includeTrash || UserStatus::Trash === $status || UserStatus::Trash !== $user->status())
                && (null === $profile || \in_array($profile, $user->profiles(), true))
                && ('' === $needle || str_contains(mb_strtolower($user->email()->value), $needle) || str_contains(mb_strtolower($user->displayName() ?? ''), $needle)),
        )));
    }

    /** Server filtering, counts and ordering precede the bounded response window.
     * @return array{items:list<StaffMember>,total:int,page:int,pages:int,size:int,counts:array<string,int>}
     */
    public function page(AdminListWindow $window, string $search, string $profile, string $status, bool $includeTrash, string $sort, string $direction): array
    {
        if (!in_array($sort, ['created', 'name', 'email', 'state', 'lastLogin'], true) || !in_array($direction, ['asc', 'desc'], true) || ('' !== $status && !UserStatus::tryFrom($status) instanceof UserStatus)) {
            throw new \InvalidArgumentException('Invalid list filter.');
        }
        $profileFilter = '' === $profile ? null : (Profile::tryFrom($profile) ?? throw new \InvalidArgumentException('Unknown profile filter.'));
        $result = $this->pages->page($window, $search, $profileFilter, '' === $status ? null : UserStatus::from($status), $includeTrash, $sort, $direction);

        return ['items' => array_map($this->member(...), $result['items']), 'total' => $result['total'], 'page' => $window->page, 'pages' => $window->pages($result['total']), 'size' => $window->size, 'counts' => $result['counts']];
    }

    /** @throws UnknownAccount */
    public function one(string $id): StaffMember
    {
        return $this->member($this->users->byId($id) ?? throw new UnknownAccount());
    }

    /** Shared invitation facts for both account directories; the caller owns membership and authorisation. */
    public function member(User $user): StaffMember
    {
        $invitation = UserStatus::Pending === $user->status() ? $this->invitations->latestFor($user->id) : null;

        if (!$invitation instanceof Invitation || LinkPurpose::Invite->value !== $invitation->purpose) {
            return StaffMember::of($user, null);
        }
        $state = match ($invitation->refusal($user, $this->clock->now())) {
            null      => 'open',
            'expired' => 'expired',
            'revoked' => 'revoked',
            default   => 'invalidated',
        };

        $occasion = [Profile::Customer] === $user->profiles() ? 'account-invitation' : StaffInvitations::MAIL;

        return StaffMember::of($user, [
            'state'     => $state,
            'expiresAt' => $invitation->expiresAt,
            'delivery'  => $this->mails->deliveryOf($occasion, $invitation->id),
            'hint'      => in_array($this->mail->scheme(), ['', 'null'], true) ? 'mail_transport' : null,
        ]);
    }
}
