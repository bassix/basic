<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Who has an e-mail address, asked in every area that keeps persons: a block names an address only with a reason (NameBlockedAddresses). */
interface HeldAddresses
{
    /**
     * @param list<string> $addresses in lower case
     *
     * @return list<string> those of them that somebody in this area has or has asked for, in lower case
     */
    public function held(array $addresses): array;
}
