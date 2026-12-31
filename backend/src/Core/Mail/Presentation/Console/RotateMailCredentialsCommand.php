<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Console;

use App\Core\Mail\Application\RotateMailCredentials;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Helper\QuestionHelper;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Question\Question;

#[AsCommand(name: 'app:secrets:rotate', description: 'Re-encrypt configured mail account credentials with the current SECRETS_KEY.')]
final readonly class RotateMailCredentialsCommand
{
    public function __construct(private RotateMailCredentials $rotation)
    {
    }

    public function __invoke(InputInterface $input, OutputInterface $output, #[Option('Read the previous 32-byte Base64 key from a private file', name: 'previous-key-file')] ?string $previousKeyFile = null): int
    {
        if (null !== $previousKeyFile) {
            // Symlinks are refused: the privacy check below must describe the file that is read, not a link's target.
            $stat = is_link($previousKeyFile) || !is_file($previousKeyFile) ? false : @stat($previousKeyFile);

            if (false === $stat) {
                $output->writeln('<error>Previous key file could not be read (it must be a regular file, not a symlink).</error>');

                return Command::FAILURE;
            }

            // The privacy check comes first: key material is never read from a group- or world-accessible file.
            if (0 !== ($stat['mode'] & 0077)) {
                $output->writeln('<error>Previous key file must be readable only by its owner.</error>');

                return Command::FAILURE;
            }
            $key = @file_get_contents($previousKeyFile);

            if (false === $key) {
                $output->writeln('<error>Previous key file could not be read.</error>');

                return Command::FAILURE;
            }
            $key = trim($key);
        } else {
            $question = new Question('Previous SECRETS_KEY (input hidden): ');
            $question->setHidden(true);
            $question->setHiddenFallback(false);
            $key = new QuestionHelper()->ask($input, $output, $question);
        }

        if (!\is_string($key) || '' === $key) {
            $output->writeln('<error>Previous key is required.</error>');

            return Command::FAILURE;
        }

        try {
            if (!$this->rotation->run($key)) {
                $output->writeln('No account credentials to rotate.');

                return Command::SUCCESS;
            }
        } catch (\Throwable) {
            $output->writeln('<error>Credentials could not be rotated. Check the previous key and retry; the command can safely resume.</error>');

            return Command::FAILURE;
        }
        $output->writeln('Mail account credentials now use the current SECRETS_KEY.');

        return Command::SUCCESS;
    }
}
