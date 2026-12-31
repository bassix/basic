<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\FixtureQueryLog;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Bridge\Doctrine\Middleware\Debug\DebugDataHolder;
use Symfony\Bridge\Doctrine\Middleware\Debug\Query;

#[Group('critical')]
final class FixtureQueryLogTest extends TestCase
{
    public function testOnlyImportQueriesAreSuppressedAndCollectionResumesAfterAFailure(): void
    {
        $log = new FixtureQueryLog(new DebugDataHolder());
        $this->query($log, 'before import');
        $failure = null;

        try {
            $log->withoutQueries(function () use ($log): never {
                $this->query($log, 'imported content');
                $log->withoutQueries(fn () => $this->query($log, 'nested import'));
                $this->query($log, 'more imported content');

                throw new \RuntimeException('Import failed.');
            });
        } catch (\RuntimeException $error) {
            $failure = $error->getMessage();
        }
        self::assertSame('Import failed.', $failure);
        $this->query($log, 'after import');
        self::assertSame(['before import', 'after import'], array_column($log->getData()['default'], 'sql'));
        $log->reset();
        self::assertSame([], $log->getData());
    }

    private function query(FixtureQueryLog $log, string $sql): void
    {
        $query = new Query($sql);
        $query->start();
        $query->stop();
        $log->addQuery('default', $query);
    }
}
