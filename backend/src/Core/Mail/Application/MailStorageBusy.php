<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** A backup holds the private mail files (#2095). Nothing was read, written or sent; the same work succeeds later. */
final class MailStorageBusy extends \RuntimeException
{
}
