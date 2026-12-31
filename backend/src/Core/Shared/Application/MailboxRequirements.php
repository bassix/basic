<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Whether this server can open a mailbox at all: the worker in the command line, the check of the settings from the web (#3124). */
interface MailboxRequirements
{
    /** Stands behind a function that `lastInWeb()` names when the command line PHP lacks it and not the one of the web server. */
    public const string COMMAND_LINE = ' (PHP CLI)';

    /** @return list<string> what the PHP of this process lacks to open a mailbox with a time limit: names of extensions, of functions, or `php` */
    public function missingHere(): array;

    /**
     * @phpstan-impure
     *
     * @return array{at: \DateTimeImmutable, missing: list<string>}|null what the last check in the admin area found, null when there was none for 30 days
     */
    public function lastInWeb(): ?array;
}
