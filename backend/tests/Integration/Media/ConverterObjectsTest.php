<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Fixtures\DemoMediaPreflight;
use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Infrastructure\FolderLookup;
use App\Core\Media\Infrastructure\GdConversion;
use App\Tests\Support\StorageObjectsCase;
use Symfony\Component\Filesystem\Filesystem;

/**
 * Everything that has an image converted, with the real converter process: before it starts, while it runs and after its last line
 * (#2284). StorageObjectsTest has the same operations with finished images, and with that every other place and moment.
 *
 * @phpstan-import-type Operation from StorageObjectsCase
 */
final class ConverterObjectsTest extends StorageObjectsCase
{
    /** @return array<string, Operation> */
    protected static function operations(): array
    {
        $image = 'private/' . self::ID . '/';
        $public = 'public/' . self::ID . '/';
        $work = 'private/work/' . self::ID . '/';
        $during = static fn (string ...$places): array => array_merge(...array_map(static fn (string $place): array => ['started:' . $place, 'ended:' . $place], array_values($places)));

        return [
            'image worker' => [
                'covers' => [],
                'places' => [$image . 'original.png', ...$during('private/', $image, $image . 'original.png', $work, $work . '480.webp', $work . '500.webp', 'public/', $public, $public . 'v2-' . self::hash() . '/')],
                'given'  => static function (StorageObjectsCase $t): void {
                    new Filesystem()->remove($t->media('public/' . self::ID));
                    $t->asset(self::ID, processing: true);
                },
                // Its pixels are read before the converter starts; after that only its place counts.
                'unread' => $during($image . 'original.png'),
                'run'    => static function (StorageObjectsCase $t): bool {
                    ($t->pipeline(new GdConversion()))(new ProcessMedia(self::ID));
                    self::assertContains($t->asset(self::ID)->status, ['ready', 'failed']);

                    return 'ready' === $t->asset(self::ID)->status;
                },
            ],
            'previews made again' => [
                'covers' => [],
                'places' => $during($image . 'original.png', $work . 'regeneration-' . self::GENERATION . '/', $work . 'regeneration-' . self::GENERATION . '/480.webp', $public . 'v2-' . self::hash() . '/480.webp'),
                'roots'  => false,
                'given'  => static function (StorageObjectsCase $t): void {
                    $t->asset(self::ID)->queueRegeneration(self::GENERATION, 0);
                    $t->entities()->flush();
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    $t->regenerator(new GdConversion())->processSynchronously(new RegenerateImage(self::ID, self::GENERATION));

                    return 'succeeded' === ($t->asset(self::ID)->regeneration['status'] ?? null);
                },
            ],
            'check of a demo set' => [
                'covers' => [],
                'places' => $during('private/', 'private/work/'),
                'roots'  => false,
                'run'    => static function (StorageObjectsCase $t): bool {
                    new DemoMediaPreflight(new GdConversion(), $t->media('private/work'), $t->entities(), new FolderLookup($t->entities()), $t->media(), 0)->check(self::set(picture: true));

                    return true;
                },
            ],
        ];
    }
}
