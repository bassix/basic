<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/** The campaign was changed by someone else (or by the sending job) between reading and writing it: nothing was written. */
final class CampaignVersionConflict extends \RuntimeException
{
}
