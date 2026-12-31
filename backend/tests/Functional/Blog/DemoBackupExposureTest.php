<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class DemoBackupExposureTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testRuntimeBackupDirectoryNeverServesItsPrivateCanary(): void
    {
        $client = self::createClient();
        $directory = self::getContainer()->getParameter('kernel.project_dir') . '/var/data/backups';

        if (!is_dir($directory)) {
            mkdir($directory, 0o700, true);
        }
        $name = 'canary-' . bin2hex(random_bytes(8)) . '.txt';
        $canary = 'test-only-private-fixture-backup-' . bin2hex(random_bytes(12));
        file_put_contents($directory . '/' . $name, $canary);
        chmod($directory . '/' . $name, 0o600);

        try {
            foreach (['/var/data/backups/', '/backend/var/data/backups/', '/backups/', '/api/../var/data/backups/'] as $prefix) {
                $response = $client->request('GET', $prefix . $name);
                self::assertSame(404, $response->getStatusCode());
                self::assertStringNotContainsString($canary, $response->getContent(false));
            }
        } finally {
            unlink($directory . '/' . $name);
        }
    }
}
