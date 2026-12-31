<?php

declare(strict_types=1);

namespace App\Tests\Support;

use PHPUnit\Framework\AssertionFailedError;

/**
 * Plants an object while the real converter process runs (#2284): PHP loads this file in the child before convert.php, by an
 * ini folder that the environment names. "started" is before its first line, "ended" after its last one; the worker waits both times.
 */
final class ConverterMoment
{
    private const string PLAN = 'CONVERTER_MOMENT';

    public static function prepare(string $base, string $moment, PlantedObject $object, string $path, bool $folder): void
    {
        file_put_contents($base . '/moment', serialize([$moment, $object->value, $path, $folder, $base]));
        @mkdir($base . '/ini');
        file_put_contents($base . '/ini/moment.ini', 'auto_prepend_file="' . __DIR__ . '/converter-moment.php"' . "\n");
        // The empty part stands for the folder that this PHP uses anyway.
        putenv('PHP_INI_SCAN_DIR=' . \PATH_SEPARATOR . $base . '/ini');
        putenv(self::PLAN . '=' . $base . '/moment');
    }

    /** @return array{bool, array<string, string>} whether it was planted, and the outside right after that */
    public static function result(string $base): array
    {
        putenv('PHP_INI_SCAN_DIR');
        putenv(self::PLAN);
        $result = is_file($base . '/moment.done') ? unserialize((string) file_get_contents($base . '/moment.done')) : null;
        @unlink($base . '/moment.done');

        if (!\is_array($result) || !isset($result[0], $result[1]) || !\is_bool($result[0]) || !\is_array($result[1])) {
            throw new AssertionFailedError('The moment never came: the converter did not run.');
        }

        return [$result[0], array_map(strval(...), $result[1])];
    }

    /** Runs in the converter process. */
    public static function run(): void
    {
        $plan = unserialize((string) file_get_contents((string) getenv(self::PLAN)));

        if (!\is_array($plan)) {
            exit(9);
        }
        [$moment, $object, $path, $folder, $base] = $plan;
        $plant = static function () use ($object, $path, $folder, $base): void {
            $planted = PlantedObject::from($object)->plant($path, $folder, $base . '/outside');
            file_put_contents($base . '/moment.done', serialize([$planted, ObjectTree::of($base . '/outside')]));
        };
        'started' === $moment ? $plant() : register_shutdown_function($plant);
    }
}
