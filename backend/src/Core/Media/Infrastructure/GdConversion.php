<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\ImageConversion;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Shared\Application\StoragePath;

final readonly class GdConversion implements ImageConversion
{
    /** More than all variants of the largest image together. */
    private const int OUTPUT = 4 * ImageLimits::BYTES;

    public function __construct(private float $seconds = ImageLimits::SECONDS)
    {
        if ($seconds <= 0 || $seconds > ImageLimits::SECONDS) {
            throw new \InvalidArgumentException('Invalid image time limit.');
        }
    }

    /** @return array{int, int} */
    public static function check(string $path, ?string $extension = null): array
    {
        return self::measure(self::read($path), $extension);
    }

    /** @return array{int, int} */
    public static function measure(string $content, ?string $extension = null): array
    {
        ImageLimits::check(\strlen($content), 1, 1);
        $mime = new \finfo(FILEINFO_MIME_TYPE)->buffer($content);
        $info = @getimagesizefromstring($content);
        $types = ['image/jpeg' => ['jpg', 'jpeg'], 'image/png' => ['png'], 'image/webp' => ['webp']];

        if (false === $mime || !isset($types[$mime]) || false === $info || $info['mime'] !== $mime || (null !== $extension && !in_array(strtolower($extension), $types[$mime], true))) {
            throw new \DomainException('Unsupported image content.');
        }
        ImageLimits::check(\strlen($content), $info[0], $info[1]);

        return [$info[0], $info[1]];
    }

    public static function orientation(string $content): int
    {
        $stream = fopen('php://memory', 'w+b');

        if (false === $stream || 'image/jpeg' !== new \finfo(FILEINFO_MIME_TYPE)->buffer($content)) {
            return 1;
        }
        fwrite($stream, $content);
        rewind($stream);
        $exif = @exif_read_data($stream, 'IFD0', true);
        fclose($stream);
        $orientation = false === $exif ? 1 : ($exif['IFD0']['Orientation'] ?? 1);

        return is_int($orientation) && $orientation >= 1 && $orientation <= 8 ? $orientation : 1;
    }

    /** @return array{int, int} the size as a visitor sees it, turned if the camera says so */
    public static function dimensions(string $path): array
    {
        return self::turned(self::read($path));
    }

    /** @return list<int> */
    public static function widths(int $width): array
    {
        return array_values(array_unique(array_map(static fn (int $size): int => min($size, $width), ImageProfile::WIDTHS)));
    }

    /**
     * The converter knows no path: it reads the original from a handle that was opened before it started, and it hands the
     * images back. They are written here, after the wait, into a folder that is checked then and under names that do not
     * exist yet. So nothing that appears in the storage meanwhile is read or written through (#2284).
     *
     * @return list<array{width: int, height: int, bytes: int}>
     */
    public function convert(string $input, string $work): array
    {
        $source = self::open($input);

        try {
            [$width, $height] = self::turned((string) stream_get_contents($source, ImageLimits::BYTES + 1));
            rewind($source);
            $images = $this->images($this->run($source), $width, $height);
        } finally {
            fclose($source);
        }

        return array_map(static function (array $image) use ($work): array {
            StoragePath::folder($work);
            $target = @fopen(StoragePath::file($work, $image['width'] . '.webp'), 'xb');

            if (false === $target) {
                throw new \RuntimeException('A converted image cannot be written.');
            }
            $written = fwrite($target, $image['content']);

            if (!fclose($target) || $written !== \strlen($image['content'])) {
                throw new \RuntimeException('A converted image cannot be written.');
            }

            return ['width' => $image['width'], 'height' => $image['height'], 'bytes' => \strlen($image['content'])];
        }, $images);
    }

    /** @return array{int, int} */
    private static function turned(string $content): array
    {
        [$width, $height] = self::measure($content);

        return self::orientation($content) >= 5 ? [$height, $width] : [$width, $height];
    }

    private static function read(string $path): string
    {
        $source = self::open($path);

        try {
            return (string) stream_get_contents($source, ImageLimits::BYTES + 1);
        } finally {
            fclose($source);
        }
    }

    /** @return resource a link or a FIFO is no image, and the second would block here for ever */
    private static function open(string $path): mixed
    {
        clearstatcache(true, $path);
        $source = is_link($path) || !is_file($path) ? false : @fopen($path, 'rb');

        return false === $source ? throw new \RuntimeException('The image cannot be read.') : $source;
    }

    /** @param resource $source
     * @return string what the converter says (convert.php) */
    private function run(mixed $source): string
    {
        $process = proc_open([PHP_BINARY, '-d', 'memory_limit=512M', '-d', 'display_errors=0', __DIR__ . '/convert.php'], [0 => $source, 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);

        if (!is_resource($process)) {
            throw new \RuntimeException('Image converter unavailable.');
        }
        $deadline = hrtime(true) + $this->seconds * 1_000_000_000;
        $output = '';

        try {
            stream_set_blocking($pipes[1], false);

            do {
                $read = [$pipes[1]];
                $write = $except = null;

                if (hrtime(true) >= $deadline) {
                    throw new \DomainException('Image conversion timed out.');
                }

                // A signal of the worker interrupts the wait; the next round goes on.
                if ((int) @stream_select($read, $write, $except, 0, 100_000) > 0) {
                    $output .= fread($pipes[1], 1 << 20);
                }

                if (\strlen($output) > self::OUTPUT) {
                    throw new \DomainException('Image conversion failed.');
                }
                $state = proc_get_status($process);
            } while (!feof($pipes[1]) || $state['running']);

            return 0 === $state['exitcode'] ? $output : throw new \DomainException('Image conversion failed.');
        } finally {
            fclose($pipes[1]);

            if (proc_get_status($process)['running']) {
                proc_terminate($process, 9);
            }
            proc_close($process);
        }
    }

    /** @return list<array{width: int, height: int, content: string}> exactly the images of the profile */
    private function images(string $output, int $width, int $height): array
    {
        $images = [];

        foreach (self::widths($width) as $size) {
            $length = \strlen($output) < 4 ? 0 : (int) (unpack('N', $output)[1] ?? 0);
            $content = substr($output, 4, $length);
            $output = substr($output, 4 + $length);
            $info = '' === $content ? false : @getimagesizefromstring($content);

            if (\strlen($content) !== $length || false === $info || IMAGETYPE_WEBP !== $info[2] || $size !== $info[0] || $info[1] !== max(1, (int) round($height * $size / $width))) {
                throw new \DomainException('Invalid image derivative.');
            }
            $images[] = ['width' => $info[0], 'height' => $info[1], 'content' => $content];
        }

        return '' === $output ? $images : throw new \DomainException('Invalid image derivative.');
    }
}
