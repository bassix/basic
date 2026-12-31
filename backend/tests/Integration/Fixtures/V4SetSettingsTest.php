<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\SetSettingsContract;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;

#[Group('critical')]
#[Group('content-v4')]
final class V4SetSettingsTest extends KernelTestCase
{
    use SetSettingsContract;

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
}
