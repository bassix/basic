<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Console;

use App\Core\Content\Application\DevelopmentPages;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:content:fixture', description: 'Load the text-only v4 development fixture into an empty page model; refused in production.')]
final class DevelopmentFixtureCommand extends Command
{
    public function __construct(private readonly DevelopmentPages $fixture)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        try {
            $locales = $this->fixture->load();
        } catch (\LogicException $refusal) {
            $output->writeln('<error>' . $refusal->getMessage() . '</error>');

            return Command::FAILURE;
        }
        $loaded = [];

        foreach (array_slice($locales, 0, 2) as $locale) {
            $loaded[] = '/' . $locale . ', /' . $locale . ('de' === $locale ? '/referenzen' : '/references');
        }
        $message = implode(', ', $loaded);

        if (isset($locales[2])) {
            $message .= '; /' . $locales[2] . ' is unpublished';
        }
        $skipped = array_values(array_diff(['en', 'de', 'fr'], $locales));
        $output->writeln('V4 fixture loaded: ' . $message . '.');

        if ([] !== $skipped) {
            $output->writeln('Skipped the default fixture languages: ' . implode(', ', $skipped) . '.');
        }

        return Command::SUCCESS;
    }
}
