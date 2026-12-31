<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** An erasure log whose ids name persons in other contexts too. Its own replay knows only the records of its context. */
interface PersonErasureLog extends ErasureLog
{
    /** @return list<string> */
    public function erasedIds(): array;

    /** @return list<string> those of them that named a member of staff and no customer */
    public function erasedStaffIds(): array;
}
