<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

use App\Core\Shared\Domain\EmailAddress;

/*
 * @deprecated Use App\Core\Shared\Domain\EmailAddress instead. Removed in v4.0.
 *
 * The autoloader opens this file when the old name is asked for first. Loading the new class declares the alias.
 */
class_exists(EmailAddress::class);
