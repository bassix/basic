<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Logging;

use App\Core\Shared\Application\SensitiveRoutePaths;
use Monolog\Attribute\AsMonologProcessor;
use Monolog\LogRecord;

/**
 * Replaces the values of sensitive keys in the context and the extra data of every log record (R-95-70).
 *
 * The log message text is scrubbed for sensitive URIs and exception messages: keys within `context` and `extra` are
 * inspected recursively, and an exception message is treated as potentially sensitive (DSNs, addresses, user input).
 * Throwables found in the data become a scalar summary without message, trace or previous exceptions, and their
 * messages (also those of previous exceptions) are removed from the record's message text, where Symfony's error
 * listener embeds them. Other objects are not normalized into the log; only their class name is kept.
 * Every value of any query string inside a string is redacted as well (`?sig=...&kind=...` becomes `?sig=[redacted]&kind=[redacted]`):
 * the framework's route-matching record carries the request URI, which would otherwise log a form token signature (R-95-37).
 * Newsletter bearer token path segments are redacted using the same prefixes as their routes and link builders.
 * IP literals are removed from messages and nested data on all channels, including worker logs.
 */
#[AsMonologProcessor]
final readonly class RedactSensitiveDataProcessor
{
    public const string REDACTED = '[redacted]';

    private const array SENSITIVE_KEYS = ['password', 'token', 'nonce', 'sig', 'authorization', 'cookie', 'email', 'name', 'subscriber_name', 'subscribername', 'message', 'body'];

    private const string SENSITIVE_SUFFIX = 'recipients';

    /** A query string: from `?` to the fragment, whitespace or a quote. */
    private const string QUERY = '/\?([^#\s"]+)/';

    public function __invoke(LogRecord $record): LogRecord
    {
        $messages = [];
        $context = $this->redact($record->context, $messages);
        $extra = $this->redact($record->extra, $messages);

        $message = $record->message;
        // Longest first, so that a wrapped message containing a shorter one is removed as a whole.
        usort($messages, static fn (string $a, string $b): int => \strlen($b) <=> \strlen($a));

        foreach (array_unique($messages) as $exceptionMessage) {
            $message = str_replace($exceptionMessage, self::REDACTED, $message);
        }

        // After the exception messages: scrubbing first would alter the text and the exact match above would fail.
        $message = $this->scrubText($message);

        return $record->with(message: $message, context: $context, extra: $extra);
    }

    /**
     * @param array<array-key, mixed> $data
     * @param list<string>            $messages collects the messages of all Throwables found in the data
     *
     * @return array<array-key, mixed>
     */
    private function redact(array $data, array &$messages): array
    {
        $result = [];

        foreach ($data as $key => $value) {
            $this->collectMessages($value, $messages);

            if (\is_string($key)) {
                $key = $this->scrubAddresses($key);
            }

            if (\is_string($key) && $this->isSensitive($key)) {
                $result[$key] = self::REDACTED;
            } elseif (\is_array($value)) {
                $result[$key] = $this->redact($value, $messages);
            } elseif ($value instanceof \Throwable) {
                $result[$key] = $this->summarize($value);
            } elseif (\is_object($value)) {
                $result[$key] = '[object ' . $value::class . ']';
            } else {
                $result[$key] = \is_string($value) ? $this->scrubText($value) : $value;
            }
        }

        return $result;
    }

    /**
     * @param list<string> $messages
     */
    private function collectMessages(mixed $value, array &$messages): void
    {
        if (\is_array($value)) {
            foreach ($value as $item) {
                $this->collectMessages($item, $messages);
            }

            return;
        }

        for ($throwable = $value instanceof \Throwable ? $value : null; $throwable instanceof \Throwable; $throwable = $throwable->getPrevious()) {
            if ('' !== $throwable->getMessage()) {
                $messages[] = $throwable->getMessage();
            }
        }
    }

    /**
     * @return array{class: class-string<\Throwable>, code: int|string, file: string, line: int}
     */
    private function summarize(\Throwable $throwable): array
    {
        return [
            'class' => $throwable::class,
            'code'  => $throwable->getCode(),
            'file'  => basename($throwable->getFile()),
            'line'  => $throwable->getLine(),
        ];
    }

    private function scrubText(string $text): string
    {
        foreach (SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES as $prefix) {
            // Match root or language-prefixed paths, also in absolute URLs; /api/newsletter/preferences/read has no path token.
            $pattern = '~(?<![\w/.-])((?:https?://[^/\s"\'<>]+)?(?:/[a-z]{2})?' . preg_quote($prefix, '~') . ')[^/?#\s"\'<>]+~';
            $text = preg_replace($pattern, '$1' . self::REDACTED, $text) ?? self::REDACTED;
        }

        return $this->scrubAddresses($this->scrubQuery($text));
    }

    private function scrubAddresses(string $text): string
    {
        if (!str_contains($text, ':') && !str_contains($text, '.')) {
            return $text;
        }

        // Include literals embedded in URLs, forwarded chains and diagnostics, regardless of field name.
        // Match mixed IPv6/IPv4 before dotted quads. Require compression or at least six colons
        // so timestamps survive. Word boundaries keep PHP class::method names intact.
        $ipv4 = '(?:[0-9]{1,3}\.){3}[0-9]{1,3}';
        $ipv6 = '(?<!\w)(?=[a-f0-9:]{0,39}::|(?:[a-f0-9]{1,4}:){6})(?:[a-f0-9]{0,4}:){2,8}(?:' . $ipv4 . '|[a-f0-9]{0,4})(?!\w)';

        return preg_replace('~' . $ipv6 . '|' . $ipv4 . '~i', self::REDACTED, $text) ?? self::REDACTED;
    }

    /**
     * Keeps the path and the parameter names of every query string in the text and replaces every value. Conservative on
     * purpose: PHP normalizes names (`%73ig`, ` sig`, `sig%00x`, `sig[]` are all `sig`), so no name is trusted to be harmless.
     */
    private function scrubQuery(string $text): string
    {
        return preg_replace_callback(self::QUERY, static function (array $match): string {
            $parts = preg_split('/([&;])/', $match[1], -1, \PREG_SPLIT_DELIM_CAPTURE);

            if (false === $parts) {
                return '?' . self::REDACTED;
            }

            foreach ($parts as $i => $part) {
                if (0 === $i % 2) {
                    $equals = strpos($part, '=');
                    $parts[$i] = false === $equals ? self::REDACTED : substr($part, 0, $equals + 1) . self::REDACTED;
                }
            }

            return '?' . implode('', $parts);
        }, $text) ?? self::REDACTED;
    }

    private function isSensitive(string $key): bool
    {
        $normalized = strtolower($key);

        return \in_array($normalized, self::SENSITIVE_KEYS, true) || str_ends_with($normalized, self::SENSITIVE_SUFFIX);
    }
}
