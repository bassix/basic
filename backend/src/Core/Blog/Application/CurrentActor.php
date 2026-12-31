<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

/** The account id of the signed-in staff member, or null outside a request (the scheduler). */
interface CurrentActor
{
    public function id(): ?string;
}
