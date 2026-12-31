<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** The users of the media and the mail storage, found in the code: a new one without a row in the table of StorageObjectsTest turns it red (#2284). */
final class StorageUsers
{
    private const string PARAMETER = '/#\[Autowire\(\'%(?:app\.media_dir|app\.mail_dir|app\.\w+\.ledger_dir)%[^\']*\'\)\]\s*(?:(?:private|protected|public|readonly) )*string \$(\w+)/';

    /** What opens or removes a file of the storage on behalf of such a class. */
    private const string ACCESS = '/\b(?:StoragePath|OriginalFile|DurableFile|LockFile|MediaCapacity|ConvertedVariants)::[a-z]|MediaRecords::removeFiles/';

    /** @return array<class-string, list<string>> class => names of the constructor parameters that hold a storage root */
    public static function classes(): array
    {
        $source = \dirname(__DIR__, 2) . '/src';
        $classes = [\App\Core\Shared\Infrastructure\Retention\FilesystemErasureLedger::class => ['root']];

        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($source, \FilesystemIterator::SKIP_DOTS)) as $file) {
            if ($file instanceof \SplFileInfo && 'php' === $file->getExtension() && 0 < preg_match_all(self::PARAMETER, (string) file_get_contents($file->getPathname()), $matches)) {
                $class = 'App' . strtr(substr($file->getPathname(), \strlen($source), -4), '/', '\\');

                if (!class_exists($class)) {
                    throw new \LogicException('No class in ' . $file->getPathname());
                }
                $classes[$class] = $matches[1];
            }
        }
        ksort($classes);

        return $classes;
    }

    /** @return list<string> "Class::method" of every method that uses a root or one of the helpers that open files there */
    public static function methods(): array
    {
        $methods = [];

        foreach (self::classes() as $class => $roots) {
            $reflection = new \ReflectionClass($class);
            $lines = file((string) $reflection->getFileName());

            foreach ($reflection->getMethods() as $method) {
                if ($method->getDeclaringClass()->getName() !== $class || $method->isConstructor() || false === $lines) {
                    continue;
                }
                $code = implode('', \array_slice($lines, (int) $method->getStartLine() - 1, (int) $method->getEndLine() - (int) $method->getStartLine() + 1));

                if (1 === preg_match(self::ACCESS, $code) || 1 === preg_match('/\$this->(?:' . implode('|', $roots) . ')\b/', $code)) {
                    $methods[] = $reflection->getShortName() . '::' . $method->getName();
                }
            }
        }
        sort($methods);

        return $methods;
    }
}
