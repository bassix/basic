<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\ModuleConfirmations;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;

#[AsCommand(name: 'app:modules:clear-obsolete-confirmations', description: 'After cutover, forget confirmations for modules without privacy fragments.')]
final readonly class ClearObsoleteConfirmationsCommand
{
    public function __construct(private ModuleConfirmations $confirmations)
    {
    }

    public function __invoke(
        #[Option('Clear all confirmations after returning to a release that predates project fragments.')]
        bool $legacyRelease = false,
    ): int {
        $this->confirmations->clearObsoleteConfirmations($legacyRelease);

        return Command::SUCCESS;
    }
}
