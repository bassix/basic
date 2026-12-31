<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MessageId;
use App\Core\Shared\Application\StoragePath;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class FilesystemMailSnapshotStore implements MailSnapshotStore
{
    /** @param (\Closure(resource): bool)|null $synchronize Native synchronization; injectable for failed-boundary tests. */
    public function __construct(#[Autowire('%app.mail_dir%')] private string $root, private ?\Closure $synchronize = null)
    {
    }

    public function stage(MailIntent $intent, string $bytes, array $preview): array
    {
        $relative = $this->path($intent);
        $path = StoragePath::file($this->root, $relative);
        StoragePath::file($this->root, $relative . '.json');
        $directory = \dirname($path);

        if (!\is_dir($directory) && !@mkdir($directory, 0700, true) && !\is_dir($directory)) {
            throw new \RuntimeException('The private mail directory is unavailable.');
        }

        if (\is_file($path)) {
            $existing = @file_get_contents($path);

            if (!\is_string($existing) || !\str_contains($existing, 'X-Basic-Intent: ' . $intent->id) || null === MessageId::inMail($existing, $intent->id)) {
                throw new \RuntimeException('An orphaned mail snapshot cannot be trusted.');
            }

            if (!\is_file($path . '.json')) {
                if ($existing !== $bytes) {
                    throw new \RuntimeException('An incomplete orphaned mail snapshot cannot be reconstructed.');
                }
                $this->installSidecar($path, $bytes, $preview, $intent->id);
            }

            $this->acknowledge($path);

            return ['path' => $relative, 'bytes' => $existing, 'sidecarSha256' => $this->sidecarHash($path, $existing)];
        }

        $temporary = $this->temporary($directory, $intent->id) ?? throw new \RuntimeException('The mail snapshot could not be staged.');

        try {
            @chmod($temporary, 0600);

            if (\strlen($bytes) !== @file_put_contents($temporary, $bytes, LOCK_EX)) {
                throw new \RuntimeException('The mail snapshot could not be written.');
            }

            $this->syncPath($temporary);

            if (!@link($temporary, $path) && !\is_file($path)) {
                throw new \RuntimeException('The mail snapshot could not be installed.');
            }
        } finally {
            if (\is_file($temporary)) {
                @unlink($temporary);
            }
        }

        if (\is_file($path) && $bytes !== @file_get_contents($path)) {
            return $this->stage($intent, $bytes, $preview);
        }
        $this->installSidecar($path, $bytes, $preview, $intent->id);
        $this->acknowledge($path);

        return ['path' => $relative, 'bytes' => $bytes, 'sidecarSha256' => $this->sidecarHash($path, $bytes)];
    }

    public function read(MailIntent $intent): string
    {
        $relative = $intent->snapshotPath();

        if (null === $relative || $relative !== $this->path($intent)) {
            throw new \RuntimeException('The mail snapshot path is unavailable.');
        }

        $bytes = @file_get_contents(StoragePath::file($this->root, $relative));

        if (!\is_string($bytes) || \strlen($bytes) !== $intent->snapshotSize() || !hash_equals((string) $intent->snapshotSha256(), hash('sha256', $bytes))) {
            throw new \RuntimeException('The mail snapshot is missing or corrupt.');
        }

        return $bytes;
    }

    public function useForDelivery(MailIntent $intent, callable $deliver, ?MailArchive $archive = null): mixed
    {
        return $deliver($this->read($intent));
    }

    public function preview(MailIntent $intent): array
    {
        $bytes = $this->read($intent);
        $json = @file_get_contents(StoragePath::file($this->root, $intent->snapshotPath() . '.json'));
        $value = \is_string($json) ? json_decode($json, true) : null;

        if (!\is_string($json) || !hash_equals((string) $intent->snapshotSidecarSha256(), hash('sha256', $json)) || !\is_array($value) || ($value['sha256'] ?? null) !== hash('sha256', $bytes) || ($value['headers'] ?? null) !== explode("\r\n\r\n", $bytes, 2)[0]) {
            throw new \RuntimeException('The mail preview evidence is unavailable.');
        }

        foreach (['subject', 'html', 'text', 'headers'] as $field) {
            if (!\is_string($value[$field] ?? null)) {
                throw new \RuntimeException('The mail preview evidence is invalid.');
            }
        }

        return ['subject' => $value['subject'], 'html' => $value['html'], 'text' => $value['text'], 'headers' => $value['headers']];
    }

    public function delete(MailIntent $intent): void
    {
        // The deterministic path also catches a crash orphan staged before snapshot metadata was committed.
        $this->deletePath($this->path($intent));
    }

    public function deletePath(string $relativePath): void
    {
        if (1 !== preg_match('/^[0-9]{4}\/(?:0[1-9]|1[0-2])\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.eml$/D', $relativePath)) {
            throw new \InvalidArgumentException('Invalid private mail content path.');
        }

        $directory = \dirname(StoragePath::entry($this->root, $relativePath));
        $entries = $this->listedEntries($directory);

        if (null === $entries) {
            $this->syncDirectories($directory);

            return;
        }
        $name = \basename($relativePath);
        $temporaryPrefix = '.mail-' . \substr($name, 0, -4) . '-';
        $foreign = false;

        foreach ($entries as $entry) {
            if ($entry !== $name && $entry !== $name . '.json' && !str_starts_with($entry, $temporaryPrefix)) {
                continue;
            }

            $foreign = $foreign || null === StoragePath::real($directory, $entry);

            if (!@unlink($directory . '/' . $entry)) {
                throw new \RuntimeException('The private mail content could not be erased.');
            }
        }
        $remaining = $this->listedEntries($directory);

        if (null === $remaining || \in_array($name, $remaining, true) || \in_array($name . '.json', $remaining, true)) {
            throw new \RuntimeException('The private mail content could not be erased.');
        }

        foreach ($remaining as $entry) {
            if (str_starts_with($entry, $temporaryPrefix)) {
                throw new \RuntimeException('The private mail content could not be erased.');
            }
        }
        $this->syncDirectories($directory);

        // Reported after the removal, so that the repeated erasure finds nothing and succeeds.
        if ($foreign) {
            throw new \RuntimeException('The private mail content held a link or a special file. It is removed; nothing behind it was touched.');
        }
    }

    /** @return list<string>|null Null only when an accessible ancestor proves this directory absent. */
    private function listedEntries(string $directory): ?array
    {
        $entries = @scandir($directory);

        if (\is_array($entries)) {
            return $entries;
        }
        $parent = \dirname($directory);

        if ($parent === $directory) {
            throw new \RuntimeException('The private mail directory is unavailable.');
        }
        $parentEntries = $this->listedEntries($parent);

        if (null === $parentEntries || !\in_array(\basename($directory), $parentEntries, true)) {
            return null;
        }

        throw new \RuntimeException('The private mail directory is unavailable.');
    }

    private function path(MailIntent $intent): string
    {
        return $intent->createdAt->format('Y/m/') . $intent->id . '.eml';
    }

    /** Not tempnam(): it goes to the temporary folder of the system when this one cannot be written, and private content with it. */
    private function temporary(string $directory, string $intentId): ?string
    {
        $path = $directory . '/.mail-' . $intentId . '-' . bin2hex(random_bytes(8));
        $handle = @fopen($path, 'xb');

        if (false === $handle) {
            return null;
        }
        fclose($handle);

        return $path;
    }

    /** @param array{subject:string,html:string,text:string} $preview */
    private function installSidecar(string $path, string $bytes, array $preview, string $intentId): void
    {
        $headers = explode("\r\n\r\n", $bytes, 2)[0];
        $content = json_encode(['sha256' => hash('sha256', $bytes), 'subject' => $preview['subject'], 'html' => $preview['html'], 'text' => $preview['text'], 'headers' => $headers], JSON_THROW_ON_ERROR);
        $temporary = $this->temporary(\dirname($path), $intentId) ?? throw new \RuntimeException('The mail preview could not be staged.');

        try {
            @chmod($temporary, 0600);

            if (\strlen($content) !== @file_put_contents($temporary, $content, LOCK_EX)) {
                throw new \RuntimeException('The mail preview could not be written.');
            }
            $this->syncPath($temporary);

            if (!@link($temporary, $path . '.json') && !\is_file($path . '.json')) {
                throw new \RuntimeException('The mail preview could not be installed.');
            }
        } finally {
            @unlink($temporary);
        }
    }

    /** Repeated for existing orphans too: presence alone never proves a successful durability boundary. */
    private function acknowledge(string $path): void
    {
        $this->syncPath($path);
        $this->syncPath($path . '.json');
        $this->syncDirectories(\dirname($path));
    }

    private function syncDirectories(string $directory): void
    {
        // Bottom-up publication includes newly created ancestors. Retrying erasure also syncs the first
        // surviving ancestor when a previously acknowledged directory entry is already absent.
        while (!\is_dir($directory)) {
            $parent = \dirname($directory);

            if ($parent === $directory) {
                throw new \RuntimeException('The private mail directory is unavailable.');
            }
            $directory = $parent;
        }

        while (true) {
            $this->syncPath($directory);
            $parent = \dirname($directory);

            if ($parent === $directory) {
                return;
            }
            $directory = $parent;
        }
    }

    private function syncPath(string $path): void
    {
        $stream = @fopen($path, 'r');

        if (false === $stream) {
            throw new \RuntimeException('The mail storage durability boundary is unavailable.');
        }

        try {
            $synced = $this->synchronize instanceof \Closure ? ($this->synchronize)($stream) : @fsync($stream);

            if (!$synced) {
                throw new \RuntimeException('The mail storage durability boundary failed.');
            }
        } finally {
            fclose($stream);
        }
    }

    private function sidecarHash(string $path, string $bytes): string
    {
        $json = @file_get_contents($path . '.json');
        $value = \is_string($json) ? json_decode($json, true) : null;

        if (!\is_array($value) || ($value['sha256'] ?? null) !== hash('sha256', $bytes) || ($value['headers'] ?? null) !== explode("\r\n\r\n", $bytes, 2)[0]) {
            throw new \RuntimeException('The mail preview evidence is unavailable.');
        }

        return hash('sha256', $json);
    }
}
