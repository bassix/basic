<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Fixtures\DemoBackup;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\QaVolumeAdmission;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Filesystem\Filesystem;

/** Earlier adopter suites enter the same admission gate, with an isolated private backup double. */
final class QaVolumeSession
{
    public static function start(QaVolumeProgress $progress, QaVolumePlan $plan, EntityManagerInterface $entities): void
    {
        $project = \dirname(__DIR__, 2) . '/var/qa-session-' . bin2hex(random_bytes(8));
        $directory = $project . '/var/data/backups';
        new Filesystem()->mkdir($directory, 0o700);
        $path = $directory . '/verified';
        file_put_contents($path, 'test-only-paired-backup');
        chmod($path, 0o600);
        $backup = new readonly class($path) implements DemoBackup {
            public function __construct(private string $path)
            {
            }

            public function create(string $engine, string $database): string
            {
                return $this->path;
            }
        };
        $admission = new QaVolumeAdmission(new FixtureSafety($entities, 'prod'), $entities, $backup, 'dev', $project);

        try {
            $admission->write('dev', true, static fn () => $progress->start($plan, $admission));
        } finally {
            new Filesystem()->remove($project);
        }
    }
}
