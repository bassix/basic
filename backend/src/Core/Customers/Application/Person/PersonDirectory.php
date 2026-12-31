<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Person;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** The bounded customer list of the person model: views by account state, counts within the search, the language and the kind. */
final readonly class PersonDirectory
{
    public const int SEARCH_MAX = 200;

    public const array VIEWS = ['', 'guest', 'account', 'trash'];

    public const array KINDS = ['', ...PersonInput::KINDS];

    public const array SORTS = ['created', 'number', 'name', PersonInput::ADDRESS, 'lastLogin'];

    public function __construct(private People $people, private InvitationDeliveries $invitations)
    {
    }

    public function one(string $id): PersonRecord
    {
        return $this->complete($this->people->find(new CustomerId($id)) ?? throw new UnknownPerson());
    }

    /** The record with what became of the invitation, as staff read it. */
    public function complete(PersonRecord $record): PersonRecord
    {
        $complete = $this->withDeliveries([$record])[0] ?? $record;

        return $complete instanceof PersonRecord ? $complete : throw new \LogicException('A record cannot change owner.');
    }

    /** @param array<array-key, mixed> $query */
    public function page(array $query, bool $combined = false, bool $accounts = true): PersonPage
    {
        $window = AdminListWindow::read($query + ['page' => '1'], 25) ?? throw new \LogicException('The customer list always has a page.');
        $search = $this->filter($query, 'q', '');
        $locale = $this->filter($query, 'locale', '');
        $kind = $this->filter($query, 'kind', '');
        $view = $this->filter($query, 'status', '');
        $sort = $this->filter($query, 'sort', 'created');
        $direction = $this->filter($query, 'direction', 'asc');

        if (('lastLogin' === $sort && !$accounts) || mb_strlen($search) > self::SEARCH_MAX || ('' !== $locale && !\in_array($locale, Person::LOCALES, true))
            || !\in_array($kind, self::KINDS, true) || !\in_array($view, self::VIEWS, true) || !\in_array($sort, self::SORTS, true) || !\in_array($direction, ['asc', 'desc'], true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'filter', 'code' => 'invalid']]);
        }
        $result = $this->people->page($window, $search, $locale, $kind, $view, $sort, $direction, $combined, $accounts);
        $total = $result['counts']['' === $view ? 'all' : $view];

        return new PersonPage($this->withDeliveries($result['items']), $total, $window->page, $window->pages($total), $window->size, $result['counts']);
    }

    /**
     * One look for all of them. Only an account that still waits has an invitation that matters.
     *
     * @param list<PersonRecord|LegacyCustomer> $records
     *
     * @return list<PersonRecord|LegacyCustomer>
     */
    private function withDeliveries(array $records): array
    {
        $invited = [];

        foreach ($records as $record) {
            if ($record instanceof PersonRecord && 'invited' === $record->account && null !== $record->accountId) {
                $invited[] = $record->accountId;
            }
        }
        $states = [] === $invited ? [] : $this->invitations->of($invited);

        return array_map(static fn (PersonRecord|LegacyCustomer $record): PersonRecord|LegacyCustomer => $record instanceof LegacyCustomer ? $record : $record->withDelivery($states[$record->accountId ?? ''] ?? null), $records);
    }

    /** @param array<array-key, mixed> $query */
    private function filter(array $query, string $key, string $default): string
    {
        $value = $query[$key] ?? $default;

        return \is_string($value) ? $value : throw new Rejected(Rejection::Validation, violations: [['field' => $key, 'code' => 'invalid']]);
    }
}
