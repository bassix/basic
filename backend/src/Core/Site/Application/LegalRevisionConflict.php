<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** A compare-and-set write found the revision changed (or taken) by someone else; nothing was written. */
final class LegalRevisionConflict extends \RuntimeException
{
}
