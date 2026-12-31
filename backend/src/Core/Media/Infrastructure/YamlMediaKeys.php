<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaKeys;
use Symfony\Component\Yaml\Yaml;

/** Reads `keys: [{key, kind, required, description}]` from the manifest files; a missing file declares nothing. */
final class YamlMediaKeys implements MediaKeys
{
    /** @var array<string, bool>|null */
    private ?array $keys = null;

    /** @param list<string> $files */
    public function __construct(private readonly array $files)
    {
    }

    public function declares(string $key): bool
    {
        return isset($this->declarations()[$key]);
    }

    public function requires(string $key): bool
    {
        return $this->declarations()[$key] ?? false;
    }

    /** @return array<string, bool> */
    private function declarations(): array
    {
        if (null === $this->keys) {
            $keys = [];

            foreach ($this->files as $file) {
                $data = is_file($file) ? Yaml::parseFile($file) : null;

                foreach (\is_array($data) && \is_array($data['keys'] ?? null) ? $data['keys'] : [] as $row) {
                    if (\is_array($row) && \is_string($row['key'] ?? null)) {
                        $keys[$row['key']] = ($keys[$row['key']] ?? false) || true === ($row['required'] ?? false);
                    }
                }
            }
            $this->keys = $keys;
        }

        return $this->keys;
    }
}
