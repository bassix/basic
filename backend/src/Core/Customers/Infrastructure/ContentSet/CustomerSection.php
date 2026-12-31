<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\ContentSet;

use App\Core\Customers\Application\Person\AddressInput;
use App\Core\Customers\Application\Person\CustomerContacts;
use App\Core\Customers\Application\Person\CustomerRecordSet;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\SetAccounts;
use App\Core\Customers\Application\PostalInput;
use App\Core\Customers\Infrastructure\Persistence\Person\DbalCustomerContacts;
use App\Core\Customers\Infrastructure\Persistence\Person\DbalPeople;
use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Infrastructure\Session\SessionRows;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\ORM\EntityManagerInterface;

/**
 * The customers a content set brings (issue 2868): `customers.json` beside `set.json`, with customers, their persons,
 * contact details and addresses, and through the port of the customer area the accounts and registrations. A set
 * without the file loads as before.
 *
 * The rows are loaded whether the customer area is available or not, as the other sections do for their modules; the
 * administration shows them where it is.
 */
final readonly class CustomerSection implements ContentSetSection
{
    /** Stable receipt numbers: a customer owns its persons, contact details, addresses and accounts. */
    private const int CUSTOMER = 20;

    private const int REGISTRATION = 21;

    private SetCustomerRecords $records;

    public function __construct(EntityManagerInterface $entities, ?People $people = null, ?AddressInput $postal = null, ?SetAccounts $accounts = null, ?CustomerRecordSet $providers = null, ?CustomerContacts $contacts = null)
    {
        $db = $entities->getConnection();
        $this->records = new SetCustomerRecords(
            $db,
            $people ?? new DbalPeople($db, new SessionRows($db), new NoMailRecords()),
            $contacts ?? new DbalCustomerContacts($db, new NoMailRecords()),
            $postal ?? new AddressInput(new PostalInput(\dirname(__DIR__, 5) . '/../frontend/libs/core/contexts/customers/countries.json')),
            $accounts,
            $providers,
        );
    }

    public static function summary(): array
    {
        return [];
    }

    public static function read(string $directory, string $name, string $receipt, array $locales): SetData
    {
        return SetCustomers::read($directory);
    }

    public static function inventory(SetContext $ctx, array $locales, \Closure $entry, \Closure $address, \Closure $mail): array
    {
        return [SetQaCustomers::KIND => SetQaCustomers::inventory($locales, $entry, $address)];
    }

    public static function prepare(SetContext $ctx, array $rows, \Closure $labels, \Closure $metadata, bool $writing): array
    {
        return SetContext::QA_ACTIVITY === $ctx->phase ? [$ctx->name . ':activity:customers' => new SetQaCustomers($rows[SetQaCustomers::KIND])] : [];
    }

    public static function accepts(SetData $data, string $phase): bool
    {
        return SetContext::QA_ACTIVITY === $phase
            ? $data instanceof SetQaCustomers
            : $data instanceof SetCustomers && \in_array($phase, [SetContext::INITIAL, SetContext::ACTIVITY, SetContext::INVENTORY, SetContext::REMOVE], true);
    }

    public function key(): string
    {
        return ModuleRegistry::CUSTOMERS;
    }

    public function order(): int
    {
        return 300;
    }

    public function validate(SetData $section, SetContext $ctx): void
    {
        if ($section instanceof SetQaCustomers) {
            $rows = $section->customers();
            $ids = array_map(static fn (array $row): string => $ctx->uuid(SetQaCustomers::KIND, $row['id']), $rows);

            if ($this->records->collides($ids, array_values(array_filter(array_merge(...array_map(static fn (array $row): array => array_column($row['persons'], PersonInput::ADDRESS), $rows)), is_string(...))))) {
                throw new \DomainException('QA volume refused: activity identity or natural key collision.');
            }

            return;
        }
        $set = $this->customers($section);

        if ($set->isEmpty() || SetContext::INITIAL === $ctx->phase) {
            return;
        }

        if (SetContext::INVENTORY !== $ctx->phase) {
            $this->records->check($set, $ctx);
        }

        // Whether the records that are there leave room is a question of a run that writes. The loaders of a set announce it
        // with `replace`; a run without it found the set loaded already and changes nothing, whatever staff did since.
        if (SetContext::ACTIVITY === $ctx->phase && $ctx->replace) {
            $this->records->preflight($set, $ctx, $this->owned($ctx, self::CUSTOMER), $this->owned($ctx, self::REGISTRATION));
        }
        $this->report($set, $ctx);
    }

    public function load(SetData $section, SetContext $ctx): void
    {
        if ($section instanceof SetQaCustomers) {
            $this->records->load($section->customers(), [], $ctx);

            return;
        }
        $set = $this->customers($section);

        if ($set->isEmpty() || SetContext::ACTIVITY !== $ctx->phase) {
            return;
        }
        $this->records->check($set, $ctx);
        $this->records->preflight($set, $ctx, $this->owned($ctx, self::CUSTOMER), $this->owned($ctx, self::REGISTRATION));

        if ($ctx->replace) {
            $this->records->replace($set, $ctx, fn () => $this->remove($set, $ctx));
        } else {
            $this->records->load($set->customers, $set->registrations, $ctx);
        }
        $this->report($set, $ctx);
    }

    public function prune(SetData $section, SetContext $ctx): void
    {
        $set = $this->customers($section);

        if (SetContext::REMOVE !== $ctx->phase) {
            $this->records->remove($ctx->obsolete[self::CUSTOMER] ?? [], $ctx->obsolete[self::REGISTRATION] ?? []);

            return;
        }

        if (!$set->isEmpty()) {
            // The mails of the invitations go with the set: the loader removes what is reported here.
            $this->report($set, $ctx);
            $this->remove($set, $ctx);
        }
    }

    /**
     * @param self::CUSTOMER|self::REGISTRATION $kind
     *
     * @return list<string> the ids earlier loads of this set left by their receipts, also those its file no longer names
     */
    private function owned(SetContext $ctx, int $kind): array
    {
        return $ctx->owned instanceof \Closure ? ($ctx->owned)($kind) : [];
    }

    /**
     * Everything of the set goes: what the file names, and what an earlier load left under a key the file no longer has.
     * The loaders prune after the load, so a customer that got another key in the file would otherwise still hold the
     * address when the load writes it under the new key.
     */
    private function remove(SetCustomers $set, SetContext $ctx): void
    {
        $this->records->remove(
            array_values(array_unique([...array_map(static fn (array $row): string => $ctx->uuid('customer', $row['id']), $set->customers), ...$this->owned($ctx, self::CUSTOMER)])),
            array_values(array_unique([...array_map(static fn (array $row): string => $ctx->uuid('customer-registration', $row['id']), $set->registrations), ...$this->owned($ctx, self::REGISTRATION)])),
        );
    }

    private function report(SetCustomers $set, SetContext $ctx): void
    {
        $receipt = $ctx->receipt ?? throw new \LogicException('Missing receipt collector.');
        $delivery = $ctx->delivery ?? throw new \LogicException('Missing delivery collector.');
        $this->records->report($set, $ctx, static fn (string $id) => $receipt(self::CUSTOMER, $id), static fn (string $id) => $receipt(self::REGISTRATION, $id), $delivery);
    }

    private function customers(SetData $section): SetCustomers
    {
        return $section instanceof SetCustomers ? $section : throw new \LogicException('Expected the customers of a set.');
    }
}
