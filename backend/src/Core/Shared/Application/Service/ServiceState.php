<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Service;

/** The state of a declared service as the backend reports it (#2121). */
enum ServiceState: string
{
    /** Reachable and ready. */
    case Ok = 'ok';

    /** Reachable, not ready yet (a model is not loaded, the service is busy or in maintenance). */
    case Standby = 'standby';

    /** Not reachable, or its answer does not meet the service contract. */
    case Down = 'down';

    /** The installation has not set the service's address up. */
    case NotSetUp = 'not_set_up';

    /** Not checked yet. */
    case Unchecked = 'unchecked';
}
