<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Console;

use App\Core\Media\Application\MediaMetadataBackfill;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:media:backfill-metadata', description: 'Backfill unknown original bytes and MIME from existing private originals, in bounded batches.')]
final readonly class BackfillMediaMetadataCommand
{
    public function __construct(private MediaMetadataBackfill $backfill)
    {
    }

    public function __invoke(OutputInterface $output): int
    {
        $output->writeln(sprintf('%d media records updated.', $this->backfill->run()));

        return Command::SUCCESS;
    }
}
