<?php

declare(strict_types=1);

namespace App\Core\Blog\Application\Upgrade;

/** The proof that a verified backup of this database exists before the upgrade writes (R-32-71). */
interface BackupEvidence
{
    /** @return string the archive that proves it
     * @throws BackupRefused when no fresh, matching archive exists */
    public function verified(): string;
}
