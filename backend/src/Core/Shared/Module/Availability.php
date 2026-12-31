<?php

declare(strict_types=1);

namespace App\Core\Shared\Module;

/**
 * Operation metadata for an endpoint that two handlers can serve (plan 31, R-31-106): an API Platform operation with
 * `extraProperties: [Availability::KEY => [<module id>, true]]` exists only while the installation makes that module
 * available, with `false` only while it does not. `AvailableOperations` drops the other one when the container is built,
 * so routes, OpenAPI and the permission dump always see one owner per method and path.
 */
final class Availability
{
    /** A permanent prefix for the same operation alongside the conditional compatibility route. */
    public const string PREFIX = 'independentPrefix';

    /** Optional response projection specific to the independent operation. */
    public const string CONTEXT = 'independentNormalizationContext';

    public const string KEY = 'availability';
}
