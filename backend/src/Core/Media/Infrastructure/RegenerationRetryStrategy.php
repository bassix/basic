<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Application\RegenerateImage;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Retry\MultiplierRetryStrategy;
use Symfony\Component\Messenger\Retry\RetryStrategyInterface;

/** Retry regeneration and failed result delivery, never an ordinary initial conversion error. */
final readonly class RegenerationRetryStrategy implements RetryStrategyInterface
{
    public function isRetryable(Envelope $message, ?\Throwable $throwable = null): bool
    {
        $job = $message->getMessage();
        $resultFailed = $job instanceof ProcessMedia && ResultQueueFailure::caused($throwable);

        return ($job instanceof RegenerateImage || $resultFailed) && new MultiplierRetryStrategy(2)->isRetryable($message, $throwable);
    }

    public function getWaitingTime(Envelope $message, ?\Throwable $throwable = null): int
    {
        return new MultiplierRetryStrategy(2, 1000, 5)->getWaitingTime($message, $throwable);
    }
}
