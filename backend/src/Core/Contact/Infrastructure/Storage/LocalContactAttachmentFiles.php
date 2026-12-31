<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Storage;

use App\Core\Contact\Application\ContactAttachmentFiles;
use App\Core\Shared\Application\StoragePath;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Filesystem\Filesystem;

/**
 * Attachments on the local disk below the persistent media volume (backed up with it), one file per generated ID, mode
 * 0600 in a 0700 directory that no web server location serves. The file name is the ID: nothing a client sent is ever a path.
 */
final readonly class LocalContactAttachmentFiles implements ContactAttachmentFiles
{
    private const string ID = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D';

    public function __construct(
        #[Autowire('%app.media_dir%/contact-attachments')]
        private string $directory,
        private int $reserve = 2 * 1024 * 1024 * 1024,
    ) {
    }

    public function put(string $id, string $source, int $limit): int
    {
        $path = StoragePath::file($this->directory, $this->name($id));
        $files = new Filesystem();
        $files->mkdir($this->directory, 0700);
        $input = fopen($source, 'rb');
        $output = @fopen($path, 'xb');

        if (false === $input || false === $output) {
            throw new \RuntimeException('Attachment storage failed.');
        }

        try {
            $copied = stream_copy_to_stream($input, $output, $limit);
        } finally {
            fclose($input);
            fclose($output);
        }
        chmod($path, 0600);

        if (false === $copied) {
            $files->remove(StoragePath::entry($this->directory, $this->name($id)));

            throw new \RuntimeException('Attachment storage failed.');
        }

        return $copied;
    }

    public function path(string $id): ?string
    {
        $path = StoragePath::real($this->directory, $this->name($id));

        return null !== $path && is_file($path) && is_readable($path) ? $path : null;
    }

    public function remove(string $id): void
    {
        StoragePath::removeFile(new Filesystem(), $this->directory, $this->name($id));
    }

    public function idsBefore(\DateTimeImmutable $before): array
    {
        $directory = StoragePath::folder($this->directory);

        if (!is_dir($directory)) {
            return [];
        }
        $ids = [];

        foreach (new \FilesystemIterator($directory, \FilesystemIterator::SKIP_DOTS) as $file) {
            if ($file instanceof \SplFileInfo && 1 === preg_match(self::ID, $file->getFilename()) && ($file->isLink() || ($file->isFile() && $file->getMTime() < $before->getTimestamp()))) {
                $ids[] = $file->getFilename();
            }
        }

        return $ids;
    }

    public function hasRoom(int $bytes): bool
    {
        $directory = StoragePath::folder($this->directory);
        new Filesystem()->mkdir($directory, 0700);
        $free = disk_free_space($directory);

        return false !== $free && $free >= $this->reserve + $bytes;
    }

    /** The name of the file is the generated ID and nothing else. */
    private function name(string $id): string
    {
        if (1 !== preg_match(self::ID, $id)) {
            throw new \InvalidArgumentException('Attachment IDs are generated UUIDs.');
        }

        return $id;
    }
}
