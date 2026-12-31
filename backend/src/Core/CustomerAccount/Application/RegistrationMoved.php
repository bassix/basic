<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/** A registration changed between reading and writing it, or another pending one holds its address. */
final class RegistrationMoved extends \RuntimeException
{
}
