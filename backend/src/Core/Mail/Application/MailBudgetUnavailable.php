<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/**
 * The mail budget could not be read or counted (settings missing, lock or count failed): the worker keeps the intent
 * queued and releases it with a delay (fail closed, R-95-12, R-95-18). The message never holds a value or a DSN.
 */
final class MailBudgetUnavailable extends \RuntimeException
{
}
