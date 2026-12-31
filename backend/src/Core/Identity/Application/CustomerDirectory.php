<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** Customer membership is checked on detail and export as well as in collection SQL. */
final readonly class CustomerDirectory
{
    public const int SEARCH_MAX = 200;

    public function __construct(
        private Users $users,
        private AccountPages $pages,
        private StaffDirectory $staff,
        private Invitations $invitations,
    ) {
    }

    public function one(string $id): CustomerMember
    {
        return $this->member($this->account($id));
    }

    public function account(string $id): User
    {
        $user = $this->users->byId($id) ?? throw new UnknownAccount();

        if (!in_array(Profile::Customer, $user->profiles(), true)) {
            throw new UnknownAccount();
        }

        return $user;
    }

    /**
     * @param array<string, mixed> $query
     *
     * @return array{
     *     items: list<CustomerMember>,
     *     total: int,
     *     page: int,
     *     pages: int,
     *     size: int,
     *     counts: array<string, int>,
     * }
     */
    public function page(array $query): array
    {
        $window = AdminListWindow::read($query + ['page' => '1'], 25);

        if (!$window instanceof AdminListWindow) {
            throw new \LogicException('The customer directory always has a page.');
        }
        $search = $this->filter($query, 'q', '');
        $locale = $this->filter($query, 'locale', '');
        $status = $this->filter($query, 'status', '');
        $sort = $this->filter($query, 'sort', 'created');
        $direction = $this->filter($query, 'direction', 'asc');
        $valid = mb_strlen($search) <= self::SEARCH_MAX
            && ('' === $locale || in_array($locale, User::LOCALES, true))
            && ('' === $status || UserStatus::tryFrom($status) instanceof UserStatus)
            && in_array($sort, ['created', 'name', 'email', 'state', 'lastLogin'], true)
            && in_array($direction, ['asc', 'desc'], true);

        if (!$valid) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'filter', 'code' => 'invalid']]);
        }
        $result = $this->pages->page(
            $window,
            $search,
            null,
            '' === $status ? null : UserStatus::from($status),
            false,
            $sort,
            $direction,
            AccountKind::Customer,
            $locale,
        );
        $result['items'] = array_map($this->member(...), $result['items']);

        return $result + ['page' => $window->page, 'pages' => $window->pages($result['total']), 'size' => $window->size];
    }

    private function member(User $user): CustomerMember
    {
        return new CustomerMember(
            $this->staff->member($user),
            $user->wasRegistered(),
            $user->registeredAt(),
            $this->invitations->confirmedAt($user->id),
            $this->invitations->invitedAt($user->id),
            $user->version(),
            $user->registrationExpired(),
        );
    }

    /** @param array<string, mixed> $query */
    private function filter(array $query, string $key, string $default): string
    {
        $value = $query[$key] ?? $default;

        if (!is_string($value)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => $key, 'code' => 'invalid']]);
        }

        return $value;
    }
}
