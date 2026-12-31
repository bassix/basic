<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Console;

use App\Core\Newsletter\Application\NewsletterHolds;
use App\Core\Shared\Application\Clock;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;

#[AsCommand(name: 'app:newsletter:hold-recovery', description: 'Hold campaign delivery after restoring without withdrawal evidence.')]
final readonly class HoldRecoveryCommand
{
    public function __construct(private NewsletterHolds $holds, private Clock $clock)
    {
    }

    public function __invoke(): int
    {
        $this->holds->setRecoveryHold(true, $this->clock->now());

        return $this->holds->recoveryHeld() ? Command::SUCCESS : Command::FAILURE;
    }
}
