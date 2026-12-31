<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\BestEffortSeeder;
use App\Core\Shared\Application\InitialContent;
use App\Core\Shared\Application\Records\FreshInstallation;
use App\Core\Shared\Application\Seeder;
use Psr\Log\LoggerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

#[AsCommand(name: 'app:seed', description: 'Create missing starter data without overwriting existing values.')]
final class SeedCommand extends Command
{
    /** @param iterable<Seeder> $seeders */
    public function __construct(#[AutowireIterator('app.seeder')] private readonly iterable $seeders, private readonly LoggerInterface $logger, private readonly FreshInstallation $fresh, private readonly ?InitialContent $content = null)
    {
        parent::__construct();
        $this->addOption('starter-blog', null, InputOption::VALUE_REQUIRED, 'Include version posts on first setup (native or docker).');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        return $this->fresh->write(fn (): int => $this->seed($input, $output));
    }

    private function seed(InputInterface $input, OutputInterface $output): int
    {
        $mode = $input->getOption('starter-blog');
        $initial = \in_array($mode, ['native', 'docker'], true) ? $this->content?->prepare('native' === $mode) : null;

        foreach ($this->seeders as $seeder) {
            try {
                $seeder->seed();
            } catch (\Throwable $error) {
                if (!$seeder instanceof BestEffortSeeder) {
                    throw $error;
                }
                // Exception messages may contain transport credentials; report only the retry instruction.
                $warning = 'Optional starter data not seeded; run app:seed to retry.';
                $output->writeln('WARNING: ' . $warning);
                $this->logger->warning($warning, ['seeder' => $seeder::class]);
            }
        }
        $output->writeln('Missing starter data seeded.');

        if ($initial instanceof \Closure) {
            $output->writeln($initial());
        }

        return Command::SUCCESS;
    }
}
