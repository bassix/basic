<?php

declare(strict_types=1);

namespace App\Tests\Support;

/**
 * Runs tests/Support/fake-smtp-server.php in a child PHP process: a real SMTP conversation for the worker, whose server
 * accepts one message and then refuses the next connection (the reconnect of SmtpTransport's restart threshold).
 */
final class FakeSmtpServer
{
    public int $port = 0;

    /** @var resource|null */
    private $process;

    public function start(): void
    {
        $process = proc_open([\PHP_BINARY, __DIR__ . '/fake-smtp-server.php'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);

        if (!\is_resource($process)) {
            throw new \RuntimeException('The fake SMTP server could not be started.');
        }
        $this->process = $process;
        $line = (string) fgets($pipes[1]);

        if (1 !== preg_match('/^PORT=(\d+)/', $line, $match)) {
            throw new \RuntimeException('The fake SMTP server did not announce its port.');
        }
        $this->port = (int) $match[1];
    }

    public function stop(): void
    {
        if (\is_resource($this->process)) {
            proc_terminate($this->process);
            proc_close($this->process);
        }
        $this->process = null;
    }
}
