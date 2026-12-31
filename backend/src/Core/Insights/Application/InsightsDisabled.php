<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

/** The module is switched off: the collection endpoint answers like an unknown address. */
final class InsightsDisabled extends \RuntimeException
{
}
