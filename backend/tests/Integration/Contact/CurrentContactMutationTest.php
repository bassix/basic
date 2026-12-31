<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

#[Group('serial')]
final class CurrentContactMutationTest extends KernelTestCase
{
    public function testLockedMutationReadsCurrentStateDespiteAnOlderOrmAndRepeatableReadSnapshot(): void
    {
        $connection = self::getContainer()->get(Connection::class);
        $shared = DriverManager::getConnection($connection->getParams());
        $id = Uuid::v7()->toRfc4122();
        $directory = sys_get_temp_dir() . '/contact-current-' . bin2hex(random_bytes(8));
        self::assertTrue(mkdir($directory, 0700));
        $shared->insert('contact_request', ['id' => $id, 'name' => 'Synthetic visitor', 'email' => 'current@example.invalid', 'subject' => null, 'message' => 'Synthetic current-state request', 'locale' => 'en', 'status' => 'read', 'ip_hash' => str_repeat('a', 64), 'content_hash' => str_repeat('b', 64), 'extra' => '[]', 'created_at' => '2031-03-04 09:00:00']);
        $project = \dirname(__DIR__, 3);
        $process = new Process([\PHP_BINARY, $project . '/tests/Support/contact-current-state.php', $id, $directory . '/ready', $directory . '/release'], $project, timeout: 30);

        try {
            $process->start();
            $until = microtime(true) + 15;

            while (!is_file($directory . '/ready') && $process->isRunning() && microtime(true) < $until) {
                usleep(10_000);
            }
            self::assertFileExists($directory . '/ready', $process->getErrorOutput());
            $shared->update('contact_request', ['status' => 'trash', 'prior_status' => 'read'], ['id' => $id]);
            touch($directory . '/release');
            $process->wait();
            self::assertSame(0, $process->getExitCode(), $process->getErrorOutput());
            self::assertSame('trash', $process->getOutput());
        } finally {
            touch($directory . '/release');
            $process->stop();
            $shared->delete('contact_request', ['id' => $id]);
            $shared->close();

            foreach (['ready', 'release'] as $file) {
                @unlink($directory . '/' . $file);
            }
            rmdir($directory);
        }
    }
}
