<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

/**
 * What a PHP lacks to open a mailbox (#3124). A server may leave out an extension or switch off single functions, so everything
 * that is called is asked for. `ImapFunctionsTest` takes the calls from the source and compares them with the lists.
 */
final class ImapFunctions
{
    private const array EXTENSIONS = ['imap', 'pcntl', 'posix'];

    /**
     * @param list<string> $needed functions
     *
     * @return list<string> names of extensions and of functions
     */
    public static function missing(array $needed): array
    {
        return self::named($needed, array_values(array_filter($needed, static fn (string $function): bool => !\function_exists($function))));
    }

    /**
     * An extension that lacks every needed function is not loaded; otherwise the function itself is the help.
     *
     * @param list<string> $needed  functions
     * @param list<string> $lacking those of them that do not exist
     *
     * @return list<string>
     */
    public static function named(array $needed, array $lacking): array
    {
        $names = [];

        foreach ($lacking as $function) {
            $extension = substr($function, 0, (int) strpos($function, '_'));
            $names[] = \in_array($extension, self::EXTENSIONS, true) && [] === array_filter($needed, static fn (string $other): bool => str_starts_with($other, $extension . '_') && !\in_array($other, $lacking, true)) ? $extension : $function;
        }

        return array_values(array_unique($names));
    }
}
