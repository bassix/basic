<?php

declare(strict_types=1);

use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Infrastructure\GdConversion;

// Standalone child: no framework, database or mail transport.
require __DIR__ . '/../Application/ImageLimitExceeded.php';

require __DIR__ . '/../Application/ImageLimits.php';

require __DIR__ . '/../Application/ImageConversion.php';

require __DIR__ . '/../Domain/ImageProfile.php';

require __DIR__ . '/GdConversion.php';

// The original comes on standard input and the images leave on standard output, each behind its length (4 bytes, big endian).
// This process gets no path: whatever happens in the storage while it works, it can neither read nor write there (#2284).
$bytes = (string) stream_get_contents(STDIN, ImageLimits::BYTES + 1);

if (!isset($argv) || 1 !== count($argv) || '' === $bytes) {
    exit(1);
}
GdConversion::measure($bytes);
$image = @imagecreatefromstring($bytes);

if (false === $image) {
    exit(1);
}
$orientation = GdConversion::orientation($bytes);
unset($bytes);

if (in_array($orientation, [2, 5, 7], true)) {
    imageflip($image, IMG_FLIP_HORIZONTAL);
}

if (4 === $orientation) {
    imageflip($image, IMG_FLIP_VERTICAL);
}
$angle = match ($orientation) {
    3       => 180,
    5, 8    => 90,
    6, 7    => -90,
    default => 0,
};

if (0 !== $angle) {
    $image = imagerotate($image, $angle, 0);

    if (false === $image) {
        exit(1);
    }
}
[$width, $height] = [imagesx($image), imagesy($image)];

foreach (GdConversion::widths($width) as $size) {
    $target = imagescale($image, $size, max(1, (int) round($height * $size / $width)));

    if (false === $target) {
        exit(1);
    }
    imagealphablending($target, false);
    imagesavealpha($target, true);

    ob_start();
    $encoded = imagewebp($target, null, 80);
    $content = (string) ob_get_clean();

    if (!$encoded || '' === $content || strlen($content) + 4 !== fwrite(STDOUT, pack('N', strlen($content)) . $content)) {
        exit(1);
    }
}
