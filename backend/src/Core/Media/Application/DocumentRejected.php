<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** A file is not an allowlisted ordinary document (wrong content, extension or structure). */
class DocumentRejected extends \DomainException
{
}
