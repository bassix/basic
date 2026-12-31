<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

#[Group('critical')]
final class MediaIsolationTest extends TestCase
{
    public function testWorkerHasNoEgressOrMailAndPhpKeepsDatabaseConnectivity(): void
    {
        $root = dirname(__DIR__, 4);
        $base = Yaml::parseFile($root . '/docker-compose.yaml');
        $worker = Yaml::parseFile($root . '/docker-compose.media-worker.yml')['services']['media-worker'];
        self::assertTrue($base['networks']['media-internal']['internal']);
        self::assertSame(['media-internal'], $worker['networks']);
        self::assertSame('null://null', $worker['environment']['MAILER_DSN']);
        self::assertSame('doctrine://default', $worker['environment']['MESSENGER_TRANSPORT_DSN']);
        self::assertSame(['media-entrypoint.sh'], $worker['entrypoint']);
        self::assertSame(<<<'SH'
            #!/bin/sh
            set -eu

            . /var/www/html/docker/php/content-model.sh
            content_model_apply /var/www/html
            exec php "$@"

            SH, file_get_contents($root . '/docker/php/media-entrypoint.sh'));
        self::assertSame('-d', $worker['command'][0]);
        self::assertSame('${APP_CONTENT_MODEL-v3}', $worker['environment']['APP_CONTENT_MODEL']);
        self::assertContains('media', $worker['command']);
        self::assertNotContains('async', $worker['command']);
        self::assertNotContains('scheduler_default', $worker['command']);
        self::assertTrue($worker['read_only']);
        self::assertSame('768m', $worker['deploy']['resources']['limits']['memory']);
        self::assertContains('no-new-privileges:true', $worker['security_opt']);
        self::assertSame(['ALL'], $worker['cap_drop']);
        $php = Yaml::parseFile($root . '/docker-compose.php.yml')['services']['php'];
        self::assertContains('internal', $php['networks']);

        foreach (['mariadb', 'postgres'] as $engine) {
            $database = Yaml::parseFile($root . '/docker-compose.' . $engine . '.yml')['services'][$engine];
            self::assertContains('internal', $database['networks']);
            self::assertContains('media-internal', $database['networks']);
        }
        $overlay = Yaml::parseFile($root . '/docker-compose.media-worker.dev.yml')['services']['media-worker'];
        self::assertArrayNotHasKey('networks', $overlay);
        self::assertArrayNotHasKey('MAILER_DSN', $overlay['environment']);
    }
}
