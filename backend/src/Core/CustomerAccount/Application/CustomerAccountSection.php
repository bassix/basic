<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerRecords;
use App\Core\Customers\Application\Person\PersonFacts;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Identity\Application\Area\AccountDevices;
use App\Core\Identity\Application\Area\AccountExports;
use App\Core\Identity\Application\Area\AreaErasures;
use App\Core\Identity\Application\Area\AreaLinks;

/**
 * What the sign-in of a person adds to the data export and what goes with their erasure (plan 31, R-31-130): the
 * account with its devices and mails. Staff and the person read the same: nothing here was entered by staff. The
 * export holds no id, token, hash or session, and no address of a mail.
 *
 * The row of the account itself goes with the person (`People`). Before that everything Identity keeps under
 * the account id goes: devices, links (a wished new address stands in one), mails and the private records of notices.
 */
final readonly class CustomerAccountSection implements CustomerRecords, PersonFacts
{
    public function __construct(
        private CustomerAccounts $accounts,
        private AccountDevices $devices,
        private AccountExports $exports,
        private AreaLinks $links,
        private AreaErasures $erasures,
    ) {
    }

    /**
     * An account that waits for its password keeps its row when staff correct the address. It is the person's sign-in, so it stays in
     * the export, but without the dates from before `$since`; devices and mails count from the moment they were created.
     */
    public function export(PersonId $person, Viewer $viewer, ?\DateTimeImmutable $since): array
    {
        $account = $this->accounts->ofPerson($person);

        return ['account' => $account instanceof AccountFacts ? [
            'status'       => $account->status,
            'createdAt'    => $this->date($account->createdAt, $since),
            'invitedAt'    => $this->date($account->invitedAt, $since),
            'confirmedAt'  => $this->date($account->confirmedAt, $since),
            'lastSignInAt' => $this->date($account->lastLoginAt, $since),
            'devices'      => $this->devices($account->id, $since),
            'messages'     => $this->exports->messages($account->id, $since),
        ] : null];
    }

    /** Nothing in the section was typed: a device has the name the software gave it. */
    public function facts(PersonId $person, ?\DateTimeImmutable $since): array
    {
        return $this->export($person, Viewer::Staff, $since);
    }

    public function typedByOthers(PersonId $person, ?\DateTimeImmutable $since): array
    {
        return [];
    }

    public function erase(PersonId $person): void
    {
        $account = $this->accounts->ofPerson($person);

        if ($account instanceof AccountFacts) {
            $this->eraseAccount($account->id);
        }
    }

    /**
     * The same by the id of the account, also for one that ends while its person stays (R-31-127).
     *
     * @param bool $filesNow false in a request of a visitor: the job of every minute deletes the mail files then
     */
    public function eraseAccount(string $accountId, bool $filesNow = true): void
    {
        $this->devices->endAll($accountId);
        $this->links->erase($accountId);
        $this->erasures->forgetMails($accountId, filesNow: $filesNow);
    }

    private function date(?\DateTimeImmutable $at, ?\DateTimeImmutable $since): ?string
    {
        return !$at instanceof \DateTimeImmutable || ($since instanceof \DateTimeImmutable && $at <= $since) ? null : $at->format(\DATE_ATOM);
    }

    /** @return iterable<array{label: string, createdAt: string, lastUsedAt: string, rememberedUntil: ?string}> */
    private function devices(string $accountId, ?\DateTimeImmutable $since): iterable
    {
        $number = 0;

        do {
            $page = $this->devices->page($accountId, ++$number, null);

            foreach ($page->items as $device) {
                if ($since instanceof \DateTimeImmutable && $device->createdAt <= $since->getTimestamp()) {
                    continue;
                }

                yield [
                    'label'           => $device->label,
                    'createdAt'       => gmdate(\DATE_ATOM, $device->createdAt),
                    'lastUsedAt'      => gmdate(\DATE_ATOM, $device->lastUsedAt),
                    'rememberedUntil' => null === $device->rememberedUntil ? null : gmdate(\DATE_ATOM, $device->rememberedUntil),
                ];
            }
        } while ($number < $page->pages);
    }
}
