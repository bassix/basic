<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Tests\Support\SetSettingsContract;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class SetSettingsTest extends KernelTestCase
{
    use SetSettingsContract;
}
