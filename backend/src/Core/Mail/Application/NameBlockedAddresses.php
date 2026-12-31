<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * A block names its address only as long as the site has a reason to know it (#2827): somebody has this address, or the outbox
 * holds a mail to it. A mail to an account that has another address by now is no reason. Without one the block keeps the keyed
 * form, in which it goes on working.
 */
final readonly class NameBlockedAddresses
{
    /** @param iterable<HeldAddresses> $areas */
    public function __construct(#[AutowireIterator('app.held_addresses')] private iterable $areas, private MailIntents $intents)
    {
    }

    /**
     * @param list<string> $addresses
     *
     * @return list<string> those that must not be named any more, as they came in
     */
    public function withoutReason(array $addresses): array
    {
        $open = [];

        foreach ($addresses as $address) {
            $open[mb_strtolower(trim($address))][] = $address;
        }

        foreach ($this->areas as $area) {
            $open = array_diff_key($open, array_flip($area->held(array_map(strval(...), array_keys($open)))));
        }

        return array_merge(...array_values(array_diff_key($open, array_flip($this->intents->sentToStrangers(array_map(strval(...), array_keys($open)))))));
    }
}
