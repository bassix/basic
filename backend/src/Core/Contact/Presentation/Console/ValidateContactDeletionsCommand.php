<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Console;

use App\Core\Contact\Application\ContactDeletionLedger;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:contact:validate-deletions', description: 'Validate a complete private contact deletion journal before restoring a database.')]
final readonly class ValidateContactDeletionsCommand
{
    private const int MAX_STDIN_BYTES = 67108864;

    public function __construct(private ContactDeletionLedger $ledger)
    {
    }

    public function __invoke(OutputInterface $output, #[Argument('Private journal path or - for standard input.')] string $path): int
    {
        $temporary = null;

        try {
            if ('-' === $path) {
                $temporary = $this->copyStdin();
                $path = $temporary;
            }
            $count = count($this->ledger->entriesFrom($path));
        } catch (\RuntimeException) {
            $output->writeln('<error>Contact deletion journal validation failed; restore must not start.</error>');

            return Command::FAILURE;
        } finally {
            if (null !== $temporary) {
                @unlink($temporary);
            }
        }

        $output->writeln(sprintf('Validated %d committed contact deletion identifiers.', $count));

        return Command::SUCCESS;
    }

    private function copyStdin(): string
    {
        $path = tempnam(sys_get_temp_dir(), 'contact-ledger-');

        if (false === $path) {
            throw new \RuntimeException('Private journal input is unavailable.');
        }

        if (!chmod($path, 0600)) {
            @unlink($path);

            throw new \RuntimeException('Private journal input is unavailable.');
        }
        $source = fopen('php://stdin', 'rb');
        $target = fopen($path, 'wb');

        if (false === $source || false === $target) {
            @unlink($path);

            throw new \RuntimeException('Private journal input is unavailable.');
        }

        try {
            $size = 0;

            while (!feof($source)) {
                $chunk = fread($source, 8192);

                if (false === $chunk) {
                    throw new \RuntimeException('Private journal input could not be read.');
                }
                $size += strlen($chunk);

                if ($size > self::MAX_STDIN_BYTES || strlen($chunk) !== fwrite($target, $chunk)) {
                    throw new \RuntimeException('Private journal input is too large or unavailable.');
                }
            }
        } catch (\Throwable $error) {
            @unlink($path);

            throw $error;
        } finally {
            fclose($source);
            fclose($target);
        }

        return $path;
    }
}
