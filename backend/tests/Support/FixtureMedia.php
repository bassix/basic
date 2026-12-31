<?php

declare(strict_types=1);

namespace App\Tests\Support;

use PHPUnit\Framework\Attributes\After;
use PHPUnit\Framework\Attributes\Before;
use Symfony\Component\Filesystem\Filesystem;

/** Starter sets reuse media IDs across installations. Only remove the directory this test created. */
trait FixtureMedia
{
    private ?string $fixtureMedia = null;

    #[Before(100)]
    protected function reserveFixtureMedia(): void
    {
        $suffix = '-fixture-' . bin2hex(random_bytes(16));
        $directory = WorkerStorage::media() . $suffix;

        if (isset($_SERVER['TEST_FIXTURE_MEDIA_SUFFIX']) || !mkdir($directory, 0700)) {
            throw new \RuntimeException('Cannot reserve private fixture media.');
        }

        $this->fixtureMedia = $directory;
        $_SERVER['TEST_FIXTURE_MEDIA_SUFFIX'] = $suffix;
    }

    #[After]
    protected function releaseFixtureMedia(): void
    {
        if (null !== $this->fixtureMedia) {
            unset($_SERVER['TEST_FIXTURE_MEDIA_SUFFIX']);
            new Filesystem()->remove($this->fixtureMedia);
        }
    }

    private function assertFixtureMedia(): void
    {
        self::assertNotNull($this->fixtureMedia);
        self::assertSame($this->fixtureMedia, self::getContainer()->getParameter('app.media_dir'));
    }
}
