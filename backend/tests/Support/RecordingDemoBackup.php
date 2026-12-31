<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Fixtures\DemoBackup;
use App\Core\Fixtures\DemoBackupFailed;

final class RecordingDemoBackup implements DemoBackup
{
    public int $calls = 0;
    public bool $fail = false;
    public ?string $cause = null;

    public function create(string $engine, string $database): string
    {
        ++$this->calls;

        if ($this->fail && null !== $this->cause) {
            throw new DemoBackupFailed($this->cause);
        }

        if ($this->fail) {
            throw new \RuntimeException('test-only-backup-secret-canary');
        }

        return '/private/test-only-demo-backup.tar.gz';
    }
}
