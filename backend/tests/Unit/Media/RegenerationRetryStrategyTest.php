<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Infrastructure\RegenerationRetryStrategy;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Stamp\RedeliveryStamp;

#[Group('critical')]
final class RegenerationRetryStrategyTest extends TestCase
{
    public function testInfrastructureRetriesAreBoundedAndDoNotChangeInitialUploadBehavior(): void
    {
        $strategy = new RegenerationRetryStrategy();
        $failure = new \RuntimeException('Database unavailable.');
        $job = new Envelope(new RegenerateImage('id', 'generation'));
        self::assertTrue($strategy->isRetryable($job, $failure));
        self::assertTrue($strategy->isRetryable($job->with(new RedeliveryStamp(1)), $failure));
        self::assertFalse($strategy->isRetryable($job->with(new RedeliveryStamp(2)), $failure));
        self::assertFalse($strategy->isRetryable(new Envelope(new ProcessMedia('id')), $failure));
        self::assertFalse($strategy->isRetryable(new Envelope(new \stdClass()), $failure));
    }
}
