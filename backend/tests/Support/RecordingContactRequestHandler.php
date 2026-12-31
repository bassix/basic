<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Contact\Application\ContactRequestReceived;

/**
 * The probe kernel's handler of ContactRequestReceived, registered after the real one: records every event and fails on
 * demand, so a test observes the rollback of the request and its planned mails (R-95-51). `$observe` runs before the throw.
 */
final class RecordingContactRequestHandler
{
    public const string FAILURE = 'canary-handler-failure the mail could not be planned';

    /** @var list<string> */
    public static array $received = [];

    public static bool $throw = false;

    /** @var (\Closure(): void)|null */
    public static ?\Closure $observe = null;

    public function __invoke(ContactRequestReceived $event): void
    {
        self::$received[] = $event->requestId;

        if (self::$observe instanceof \Closure) {
            (self::$observe)();
        }

        if (self::$throw) {
            throw new \RuntimeException(self::FAILURE);
        }
    }
}
