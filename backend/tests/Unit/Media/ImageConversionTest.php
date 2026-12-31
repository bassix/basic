<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Infrastructure\GdConversion;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;

#[Group('critical')]
final class ImageConversionTest extends TestCase
{
    private string $directory = '';

    protected function setUp(): void
    {
        $this->directory = dirname(__DIR__, 3) . '/var/media-test-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir($this->directory . '/work');
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->directory);
    }

    public function testPolyglotPayloadNeverSurvivesReencoding(): void
    {
        $fixture = dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png';
        self::assertStringContainsString('MEDIA_CANARY', (string) file_get_contents($fixture));
        new GdConversion()->convert($fixture, $this->directory . '/work');
        $output = (string) file_get_contents($this->directory . '/work/8.webp');
        self::assertStringNotContainsString('MEDIA_CANARY', $output);
        self::assertStringNotContainsString('<?php', $output);
        self::assertStringNotContainsString('<script', $output);
        self::assertSame([8, 8], GdConversion::check($this->directory . '/work/8.webp', 'webp'));
        $variants = glob($this->directory . '/work/*');
        self::assertNotFalse($variants);
        self::assertCount(1, $variants);
    }

    #[DataProvider('formats')]
    public function testSupportedFormatsProduceResponsiveWebp(string $format): void
    {
        $path = $this->directory . '/source.' . $format;
        $image = imagecreatetruecolor(1700, 850);
        self::assertNotFalse($image);
        match ($format) {
            'jpg'   => imagejpeg($image, $path),
            'png'   => imagepng($image, $path),
            'webp'  => imagewebp($image, $path),
            default => throw new \LogicException('Unknown test format.'),
        };
        self::assertSame([1700, 850], GdConversion::check($path, $format));
        $variants = new GdConversion()->convert($path, $this->directory . '/work');
        self::assertSame([160, 480, 960, 1600, 1700], array_column($variants, 'width'));

        foreach ($variants as $variant) {
            $width = $variant['width'];
            self::assertSame([$width, $width / 2], GdConversion::check($this->directory . '/work/' . $width . '.webp'));
            self::assertSame($width / 2, $variant['height']);
            self::assertSame(filesize($this->directory . '/work/' . $width . '.webp'), $variant['bytes']);
        }
    }

    /** @return iterable<array{string}> */
    public static function formats(): iterable
    {
        yield ['jpg'];

        yield ['png'];

        yield ['webp'];
    }

    /** @param list<int> $expected */
    #[DataProvider('orientations')]
    public function testOrientationAndMirroringUseOriginalPixelsAndStripMetadata(int $orientation, array $expected): void
    {
        $image = imagecreatetruecolor(64, 32);
        self::assertNotFalse($image);
        $colors = [0xFF0000, 0x00FF00, 0x0000FF, 0xFFFF00];

        foreach ($colors as $i => $color) {
            imagefilledrectangle($image, ($i % 2) * 32, intdiv($i, 2) * 16, ($i % 2) * 32 + 31, intdiv($i, 2) * 16 + 15, $color);
        }
        $path = $this->directory . '/oriented.jpg';
        imagejpeg($image, $path, 100);
        $jpeg = (string) file_get_contents($path);
        $private = "PRIVATE-EXIF-CANARY\0";
        $exif = "Exif\0\0II" . pack('vVv', 42, 8, 2) . pack('vvVv', 0x112, 3, 1, $orientation) . "\0\0" . pack('vvVV', 0x10E, 2, strlen($private), 38) . pack('V', 0) . $private;
        file_put_contents($path, substr($jpeg, 0, 2) . "\xff\xe1" . pack('n', strlen($exif) + 2) . $exif . substr($jpeg, 2));
        $metadata = exif_read_data($path, 'IFD0', true);
        self::assertIsArray($metadata);
        self::assertSame('PRIVATE-EXIF-CANARY', $metadata['IFD0']['ImageDescription']);
        $hash = hash_file('sha256', $path);
        $variants = new GdConversion()->convert($path, $this->directory . '/work');
        [$width, $height] = $orientation >= 5 ? [32, 64] : [64, 32];
        self::assertSame([['width' => $width, 'height' => $height, 'bytes' => filesize($this->directory . '/work/' . $width . '.webp')]], $variants);
        self::assertSame($hash, hash_file('sha256', $path));
        $output = (string) file_get_contents($this->directory . '/work/' . $width . '.webp');
        self::assertStringNotContainsString('Exif', $output);
        self::assertStringNotContainsString('PRIVATE-EXIF-CANARY', $output);
        $decoded = imagecreatefromstring($output);
        self::assertNotFalse($decoded);

        foreach ([[3, 3], [$width - 4, 3], [3, $height - 4], [$width - 4, $height - 4]] as $i => [$x, $y]) {
            $actual = imagecolorat($decoded, $x, $y);
            self::assertNotFalse($actual);

            foreach ([0, 8, 16] as $shift) {
                self::assertEqualsWithDelta(($colors[$expected[$i]] >> $shift) & 255, ($actual >> $shift) & 255, 25);
            }
        }
    }

    /** @return iterable<array{int, list<int>}> */
    public static function orientations(): iterable
    {
        yield [1, [0, 1, 2, 3]];

        yield [2, [1, 0, 3, 2]];

        yield [3, [3, 2, 1, 0]];

        yield [4, [2, 3, 0, 1]];

        yield [5, [0, 2, 1, 3]];

        yield [6, [2, 0, 3, 1]];

        yield [7, [3, 1, 2, 0]];

        yield [8, [1, 3, 0, 2]];
    }

    public function testFiniteV2ProfileStopsAt3840AndNeverChangesTheOriginal(): void
    {
        $image = imagecreatetruecolor(4000, 40);
        self::assertNotFalse($image);
        $path = $this->directory . '/wide.png';
        imagepng($image, $path);
        $hash = hash_file('sha256', $path);
        $variants = new GdConversion()->convert($path, $this->directory . '/work');
        self::assertSame([160, 480, 960, 1600, 2560, 3840], array_column($variants, 'width'));
        self::assertSame($hash, hash_file('sha256', $path));
        self::assertCount(6, $variants);
    }

    public function testContentTypeMismatchIsRejected(): void
    {
        $this->expectException(\DomainException::class);
        GdConversion::check(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', 'jpg');
    }

    public function testScriptMasqueradingAsImageIsRejected(): void
    {
        file_put_contents($this->directory . '/script.jpg', '<?php echo "CANARY";');
        $this->expectException(\DomainException::class);
        GdConversion::check($this->directory . '/script.jpg', 'jpg');
    }

    public function testValidHeaderWithoutDecodablePixelsFails(): void
    {
        $path = $this->directory . '/broken.png';
        $fixture = (string) file_get_contents(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        file_put_contents($path, substr($fixture, 0, 33));
        self::assertSame([8, 8], GdConversion::check($path));
        $this->expectException(\DomainException::class);
        new GdConversion()->convert($path, $this->directory . '/work');
    }

    public function testAnOutputThatIsThereAlreadyIsNeverWrittenThrough(): void
    {
        file_put_contents($this->directory . '/canary', 'canary');
        symlink($this->directory . '/canary', $this->directory . '/work/8.webp');

        try {
            new GdConversion()->convert(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', $this->directory . '/work');
            self::fail('A link was accepted.');
        } catch (\RuntimeException) {
        }
        self::assertSame('canary', file_get_contents($this->directory . '/canary'));
    }

    public function testTransparencySurvivesConversion(): void
    {
        $image = imagecreatetruecolor(10, 10);
        self::assertNotFalse($image);
        imagealphablending($image, false);
        imagesavealpha($image, true);
        $transparent = imagecolorallocatealpha($image, 0, 0, 0, 127);
        self::assertNotFalse($transparent);
        imagefill($image, 0, 0, $transparent);
        imagepng($image, $this->directory . '/alpha.png');
        new GdConversion()->convert($this->directory . '/alpha.png', $this->directory . '/work');
        $result = imagecreatefromwebp($this->directory . '/work/10.webp');
        self::assertNotFalse($result);
        $color = imagecolorat($result, 0, 0);
        self::assertNotFalse($color);
        self::assertSame(127, imagecolorsforindex($result, $color)['alpha']);
    }

    public function testByteLimitRejectsBeforeReadingPixels(): void
    {
        $file = fopen($this->directory . '/oversize.png', 'wb');
        self::assertIsResource($file);
        ftruncate($file, ImageLimits::BYTES + 1);
        fclose($file);
        $this->expectException(\DomainException::class);
        GdConversion::check($this->directory . '/oversize.png');
    }

    public function testForgedOversizeDimensionsAreRejected(): void
    {
        $fixture = (string) file_get_contents(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        file_put_contents($this->directory . '/large.png', substr_replace($fixture, pack('N', ImageLimits::EDGE + 1), 16, 4));
        $this->expectException(\DomainException::class);
        GdConversion::check($this->directory . '/large.png');
    }

    public function testTimeLimitTerminatesTheChild(): void
    {
        $this->expectException(\DomainException::class);
        $this->expectExceptionMessageIs('Image conversion timed out.');
        new GdConversion(0.000001)->convert(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', $this->directory . '/work');
    }

    #[DataProvider('invalidTimeLimits')]
    public function testInvalidTimeLimitIsRejected(float $seconds): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIs('Invalid image time limit.');
        new GdConversion($seconds);
    }

    /** @return iterable<string, array{float}> */
    public static function invalidTimeLimits(): iterable
    {
        yield 'zero' => [0.0];

        yield 'negative' => [-1.0];

        yield 'above maximum' => [ImageLimits::SECONDS + 1];
    }

    public function testStandaloneConverterRejectsMissingInputWithoutWarnings(): void
    {
        $errors = $this->directory . '/errors';
        $process = proc_open(
            [PHP_BINARY, '-d', 'display_errors=stderr', '-d', 'log_errors=0', dirname(__DIR__, 3) . '/src/Core/Media/Infrastructure/convert.php'],
            [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', $errors, 'w']],
            $pipes,
        );
        self::assertIsResource($process);
        self::assertSame(1, proc_close($process));
        self::assertSame('', file_get_contents($errors));
    }
}
