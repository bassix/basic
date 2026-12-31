<?php

declare(strict_types=1);

namespace App\Tests\Support;

/**
 * The media and mail folders of one ParaTest worker (#1955): `var/media` becomes `var/media-2`. The container has them as the parameters
 * `app.media_dir` and `app.mail_dir` (config/pins/test.yaml); this is for code of the tests that has no container.
 */
final class WorkerStorage
{
    public static function suffix(string $token): string
    {
        return 1 === preg_match('/^[0-9]+$/', $token) ? '-' . $token : '';
    }

    public static function media(): string
    {
        return self::folder('media');
    }

    public static function mail(): string
    {
        return self::folder('mail');
    }

    private static function folder(string $name): string
    {
        $suffix = $_SERVER['TEST_WORKER_SUFFIX'] ?? getenv('TEST_WORKER_SUFFIX');

        return \dirname(__DIR__, 2) . '/var/' . $name . (\is_string($suffix) ? $suffix : '');
    }
}
