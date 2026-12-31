<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Console;

use App\Core\Media\Application\ReleaseInventory;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Host deployment authority is required. A digest is an exact decision identifier, never a signature. */
#[AsCommand(name: 'app:media:release-inventory', description: 'Privately inventory current public previews; apply only an exact operator-approved set behind maintenance gates.')]
final class ReleaseInventoryCommand extends Command
{
    public function __construct(private readonly ReleaseInventory $inventory, private readonly Clock $clock, #[Autowire('%app.media_dir%')] private readonly string $storage)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('dry-run', null, InputOption::VALUE_NONE)
            ->addOption('report', null, InputOption::VALUE_REQUIRED, 'Private operator report outside the media volume.')
            ->addOption('external-use', null, InputOption::VALUE_REQUIRED|InputOption::VALUE_IS_ARRAY, 'Exact asset UUID:reason for an operator-reviewed external use.')
            ->addOption('apply', null, InputOption::VALUE_NONE)
            ->addOption('approve-report', null, InputOption::VALUE_REQUIRED)
            ->addOption('approve-assets', null, InputOption::VALUE_REQUIRED, 'Exact comma-separated candidate UUIDs.')
            ->addOption('actor', null, InputOption::VALUE_REQUIRED)
            ->addOption('approval', null, InputOption::VALUE_REQUIRED, 'Operator approval reference.')
            ->addOption('ingress-gated', null, InputOption::VALUE_NONE, 'Acknowledge every old byte origin is in maintenance.')
            ->addOption('writers-drained', null, InputOption::VALUE_NONE, 'Acknowledge writers and import/configuration jobs are stopped and drained.');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $path = $input->getOption('report');

        if (!is_string($path) || '' === $path || $input->getOption('dry-run') === $input->getOption('apply')) {
            $output->writeln('<error>Choose --dry-run or --apply and a private --report outside media storage.</error>');

            return Command::INVALID;
        }

        if (str_contains($path, '://')) {
            return $this->refuse($output, $path, 'use a local file path');
        }
        $dryRun = true === $input->getOption('dry-run');
        clearstatcache(true);
        $parent = realpath(dirname($path));

        if (false === $parent || !is_dir($parent)) {
            return $this->refuse($output, $path, 'no such folder or folder inaccessible');
        }
        $problem = $this->pathProblem($path, $parent, $dryRun);

        if (null !== $problem) {
            return $this->refuse($output, $path, $problem);
        }

        try {
            if ($dryRun) {
                $external = [];

                foreach ($input->getOption('external-use') as $value) {
                    $parts = explode(':', $value, 2);

                    if (2 !== count($parts) || isset($external[$parts[0]])) {
                        throw new \InvalidArgumentException();
                    }
                    $external[$parts[0]] = $parts[1];
                }

                if (!$this->trustedFolder($parent)) {
                    return $this->refuse($output, $path, 'unsafe folder or ancestor, check ownership and write permissions');
                }
                // Never traverse the supplied aliases again after checking the canonical parent.
                $target = $parent . '/' . basename($path);
                $oldMask = umask(0077);

                try {
                    $handle = @fopen($target, 'x');
                } finally {
                    umask($oldMask);
                }

                if (false === $handle) {
                    return $this->refuse($output, $path, 'not writable, check folder permissions and filename');
                }
                $written = false;

                try {
                    // A default POSIX ACL can override umask. Never repair permissions by a replaceable name.
                    if (!$this->privateReport($handle)) {
                        return $this->refuse($output, $path, 'permissions must be 0600, check the folder default ACL');
                    }
                    $report = $this->inventory->report($this->clock->now(), $external);
                    $bytes = json_encode($report, JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES|JSON_PRETTY_PRINT) . "\n";

                    if (!$this->privateReport($handle)) {
                        return $this->refuse($output, $path, 'permissions must remain 0600', Command::FAILURE);
                    }
                    $written = @fwrite($handle, $bytes) === strlen($bytes) && @fflush($handle);

                    if (!$written) {
                        return $this->refuse($output, $path, 'write failed, check free space', Command::FAILURE);
                    }
                } finally {
                    if (!$written) {
                        $this->removeReservation($handle, $target);
                    }
                    fclose($handle);
                }
                $output->writeln('Report digest: ' . $report['digest']);
                $output->writeln('Candidates: ' . count($report['candidates']) . '; unknown: ' . count($report['unknown']) . '; invalid: ' . count($report['invalid']) . '; scheduled: ' . count($report['scheduled']));

                return Command::SUCCESS;
            }

            if (true !== $input->getOption('ingress-gated') || true !== $input->getOption('writers-drained') || [] !== $input->getOption('external-use')) {
                throw new \InvalidArgumentException();
            }
            $bytes = @file_get_contents($path);

            if (false === $bytes) {
                return $this->refuse($output, $path, 'not readable');
            }

            try {
                $report = json_decode($bytes, true, 20, JSON_THROW_ON_ERROR);
            } catch (\JsonException) {
                return $this->refuse($output, $path, 'invalid JSON');
            }
            $digest = $input->getOption('approve-report');
            $assets = $input->getOption('approve-assets');
            $actor = $input->getOption('actor');
            $approval = $input->getOption('approval');

            if (!is_array($report) || !is_string($digest) || !is_string($assets) || !is_string($actor) || !is_string($approval)) {
                throw new \InvalidArgumentException();
            }
            $result = $this->inventory->apply($report, $digest, explode(',', $assets), $actor, $approval);
            $output->writeln('Released: ' . $result['released'] . '; identical decisions unchanged: ' . $result['unchanged']);

            return Command::SUCCESS;
        } catch (\Throwable $error) {
            if (!$dryRun && $error instanceof Rejected && Rejection::VersionConflict === $error->reason) {
                $output->writeln('<error>Inventory failed or conflicts with current evidence. Keep ingress gated; refresh and review the exact report.</error>');
            } else {
                $output->writeln('<error>Inventory failed. Keep ingress gated and check the command options and report.</error>');
            }

            return Command::FAILURE;
        }
    }

    /**
     * @param resource $handle
     *
     * @phpstan-impure File permissions can change during the scan.
     */
    private function privateReport($handle): bool
    {
        $opened = fstat($handle);

        return false !== $opened && 0100600 === $opened['mode'] && 1 === $opened['nlink'];
    }

    private function trustedFolder(string $parent): bool
    {
        if (!function_exists('posix_geteuid')) {
            return false;
        }

        // Each verified directory protects the next entry from replacement during creation or cleanup.
        $directories = [$parent];

        while (dirname($parent) !== $parent) {
            $parent = dirname($parent);
            $directories[] = $parent;
        }

        clearstatcache(true);

        foreach (array_reverse($directories) as $directory) {
            $info = @lstat($directory);

            if (false === $info || 0040000 !== ($info['mode'] & 0170000) || 0 !== ($info['mode'] & 0022) || !in_array($info['uid'], [0, posix_geteuid()], true)) {
                return false;
            }
        }

        return true;
    }

    /** @param resource $handle */
    private function removeReservation($handle, string $target): void
    {
        if (!$this->trustedFolder(dirname($target))) {
            return;
        }
        $opened = fstat($handle);
        $named = @lstat($target);

        if (false !== $opened && false !== $named && 1 === $opened['nlink'] && $opened['dev'] === $named['dev'] && $opened['ino'] === $named['ino']) {
            @unlink($target);
        }
    }

    private function pathProblem(string $path, string $parent, bool $dryRun): ?string
    {
        $media = realpath($this->storage);

        return match (true) {
            str_ends_with($path, '/')                                                             => 'expected a filename',
            is_link($path)                                                                        => 'symbolic link refused',
            false !== $media && ($parent === $media || str_starts_with($parent, $media . '/'))    => 'inside media storage',
            $dryRun && function_exists('posix_geteuid') && fileowner($parent) !== posix_geteuid() => 'folder not owned by the current user',
            $dryRun && !file_exists($path)                                                        => null,
            !is_file($path)                                                                       => 'missing or not a regular file',
            function_exists('posix_geteuid') && fileowner($path) !== posix_geteuid()              => 'file not owned by the current user',
            $dryRun                                                                               => 'already exists, choose a new name',
            false === ($mode = @fileperms($path)) || ($mode & 0077) !== 0                         => 'permissions must be private',
            false === ($size = @filesize($path)) || $size > 64 * 1024 * 1024                      => 'size unknown or larger than 64 MiB',
            default                                                                               => null,
        };
    }

    private function refuse(OutputInterface $output, string $path, string $reason, int $status = Command::INVALID): int
    {
        $output->writeln('Report ' . addcslashes($path, "\000..\037\177") . ' (' . $reason . ').', OutputInterface::OUTPUT_RAW);

        return $status;
    }
}
