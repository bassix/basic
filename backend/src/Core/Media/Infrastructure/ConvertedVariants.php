<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * The files of one conversion. Both workers check them when the conversion has ended and again under the lock for the
 * publication, because they wait for it: what appeared or changed in between is not published (#2284).
 */
final class ConvertedVariants
{
    /** @param list<array{width: int, height: int, bytes: int}> $variants
     * @return array<int, string>|null width => SHA-256; null unless the folder holds exactly these images as regular files */
    public static function checksums(VerifiedMediaFiles $files, string $folder, int $width, int $height, array $variants): ?array
    {
        $expected = ['.', '..', ...array_map(static fn (array $variant): string => $variant['width'] . '.webp', $variants)];
        sort($expected);

        if (array_column($variants, 'width') !== GdConversion::widths($width) || is_link($folder) || @scandir($folder) !== $expected) {
            return null;
        }
        $checksums = [];

        foreach ($variants as $variant) {
            $path = $folder . '/' . $variant['width'] . '.webp';

            if (is_link($path) || !is_file($path)) {
                return null;
            }

            try {
                $actual = $files->inspect($path);
            } catch (NotFoundHttpException) {
                return null;
            }

            if ('image/webp' !== $actual['mime'] || $actual['width'] !== $variant['width'] || $actual['height'] !== max(1, (int) round($height * $variant['width'] / $width)) || $actual['height'] !== $variant['height'] || $actual['bytes'] !== $variant['bytes']) {
                return null;
            }
            $checksums[$variant['width']] = $actual['checksum'];
        }

        return $checksums;
    }
}
