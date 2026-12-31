<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Infrastructure\Logging\RedactSensitiveDataProcessor;
use Monolog\Level;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Bundle\FrameworkBundle\Routing\AttributeRouteControllerLoader;
use Symfony\Component\Config\FileLocator;
use Symfony\Component\Routing\Loader\AttributeDirectoryLoader;

#[Group('critical')]
final class RedactSensitiveDataProcessorTest extends TestCase
{
    public function testClientAddressesAreRemovedFromEveryField(): void
    {
        $record = $this->record(
            message: 'Peer 192.0.2.41:8443 via [2001:db8::17]:443',
            context: ['headers' => ['forwarded' => '::ffff:198.51.100.81, 2001:db8:1:2:3:4:5:6']],
            extra: ['peer' => '::1', 'status' => 502, '::1:2:3:4:5:6:7' => '10:25:32'],
        );

        $result = new RedactSensitiveDataProcessor()($record);

        self::assertSame('Peer [redacted]:8443 via [[redacted]]:443', $result->message);
        self::assertSame('[redacted], [redacted]', $result->context['headers']['forwarded']);
        self::assertSame(['peer' => '[redacted]', 'status' => 502, '[redacted]' => '10:25:32'], $result->extra);
    }

    /**
     * @return iterable<string, array{string}>
     */
    public static function sensitiveKeys(): iterable
    {
        foreach (['password', 'token', 'nonce', 'sig', 'authorization', 'cookie', 'email', 'name', 'subscriber_name', 'subscriberName', 'NAME', 'message', 'body', 'toRecipients', 'ccRecipients', 'Recipients'] as $key) {
            yield $key => [$key];
        }

        yield 'upper case' => ['PASSWORD'];

        yield 'mixed case' => ['Authorization'];

        yield 'suffix lower case' => ['bccrecipients'];
    }

    /** @return iterable<string, array{string, string}> */
    public static function queryStrings(): iterable
    {
        yield 'plain sig' => ['/api/x?sig=canary', '/api/x?sig=[redacted]'];

        yield 'token' => ['/api/x?token=canary', '/api/x?token=[redacted]'];

        yield 'non sensitive' => ['/api/x?kind=email', '/api/x?kind=[redacted]'];

        yield 'encoded name' => ['/api/x?%73ig=canary&%74oken=canary', '/api/x?%73ig=[redacted]&%74oken=[redacted]'];

        yield 'leading space' => ['/api/x?%20sig=canary', '/api/x?%20sig=[redacted]'];

        yield 'NUL in name' => ['/api/x?sig%00ignored=canary', '/api/x?sig%00ignored=[redacted]'];

        yield 'array name' => ['/api/x?sig[]=canary&sig%5B0%5D=canary', '/api/x?sig[]=[redacted]&sig%5B0%5D=[redacted]'];

        yield 'semicolon separator' => ['/api/x?a=1;sig=canary&b=2', '/api/x?a=[redacted];sig=[redacted]&b=[redacted]'];

        yield 'repeated keys' => ['/api/x?sig=one&sig=two', '/api/x?sig=[redacted]&sig=[redacted]'];

        yield 'value with NUL, plus and spaces' => ['/api/x?a=%00x+y%20z&sig=c', '/api/x?a=[redacted]&sig=[redacted]'];

        yield 'fragment kept' => ['/a?token=canary#frag?x=1', '/a?token=[redacted]#frag?x=[redacted]'];

        yield 'bare segment' => ['/a?canary-secret-without-equals', '/a?[redacted]'];

        yield 'full uri' => ['http://localhost/api/operator/contact?kind=email&ts0=1&ts=2&sig=ab', 'http://localhost/api/operator/contact?kind=[redacted]&ts0=[redacted]&ts=[redacted]&sig=[redacted]'];

        yield 'no query' => ['http://localhost/api/health', 'http://localhost/api/health'];

        yield 'question mark in prose' => ['Is this ok? yes', 'Is this ok? yes'];
    }

    /** @return iterable<string, array{string}> */
    public static function newsletterTokenPaths(): iterable
    {
        $loader = new AttributeDirectoryLoader(new FileLocator(), new AttributeRouteControllerLoader());
        $routes = $loader->load(__DIR__ . '/../../../src/Core/Newsletter/Presentation') ?? throw new \LogicException('Newsletter routes were not loaded.');

        foreach ($routes as $name => $route) {
            if (str_contains($route->getPath(), '{token}')) {
                yield $name => [$route->getPath()];
            }
        }

        // Frontend pages can also reach the backend as request paths; keep these independent of the registry.
        foreach (['confirm', 'unsubscribe', 'preferences'] as $action) {
            yield 'frontend ' . $action => ['/de/newsletter/' . $action . '/{token}'];
        }
    }

    #[DataProvider('newsletterTokenPaths')]
    public function testNewsletterTokenPathsAreRedactedThroughoutTheRecord(string $path): void
    {
        foreach (['', '?token=canary-query#section', '/details'] as $suffix) {
            $requestPath = str_replace('{token}', 'canary-path-token', $path) . $suffix;
            $uri = 'https://example.invalid' . $requestPath;
            $expected = str_replace(['canary-path-token', 'canary-query'], '[redacted]', $uri);
            $expectedPath = str_replace(['canary-path-token', 'canary-query'], '[redacted]', $requestPath);
            $result = new RedactSensitiveDataProcessor()($this->record(
                message: 'Matched "' . $uri . '" while loading ' . $uri,
                context: ['request_uri' => $uri, 'nested' => ['uri' => $uri, 'exception' => 'Failed for "' . $uri . '"']],
                extra: ['path' => $requestPath, 'nested' => ['url' => $uri]],
            ));

            self::assertSame('Matched "' . $expected . '" while loading ' . $expected, $result->message);
            self::assertSame(['request_uri' => $expected, 'nested' => ['uri' => $expected, 'exception' => 'Failed for "' . $expected . '"']], $result->context);
            self::assertSame(['path' => $expectedPath, 'nested' => ['url' => $expected]], $result->extra);
            self::assertStringNotContainsString('canary-', json_encode([$result->message, $result->context, $result->extra], \JSON_THROW_ON_ERROR));
        }
    }

    public function testPathsWithoutATokenRouteStayUnchanged(): void
    {
        foreach (['/de/newsletter/lists/canary-public-id', '/api/newsletter/preferences/read', '/api/newsletter/confirm', '/api/newsletter/unsubscribe'] as $path) {
            $uri = 'https://example.invalid' . $path;
            $record = $this->record(message: 'Matched ' . $uri, context: ['request_uri' => $uri], extra: ['path' => $path]);

            self::assertEquals($record, new RedactSensitiveDataProcessor()($record));
        }
    }

    #[DataProvider('queryStrings')]
    public function testQueryStringValuesAreRedactedInMessageContextAndNestedValues(string $text, string $expected): void
    {
        $result = new RedactSensitiveDataProcessor()($this->record(message: 'Matched ' . $text . ' done', context: ['request_uri' => $text, 'nested' => ['url' => $text]], extra: ['uri' => $text]));

        self::assertSame('Matched ' . $expected . ' done', $result->message);
        self::assertSame($expected, $result->context['request_uri']);
        self::assertSame($expected, $result->context['nested']['url']);
        self::assertSame(['uri' => $expected], $result->extra);
    }

    public function testAnExceptionMessageWithAQueryStringIsRemovedFromTheMessageText(): void
    {
        $exceptionMessage = 'Connection failed for mysql://app:canary-password@db/basic?charset=utf8mb4&password=canary-password';
        $record = $this->record(
            message: 'Uncaught PHP Exception RuntimeException: "' . $exceptionMessage . '" at X.php line 3 while loading /a?token=canary-token',
            context: ['exception' => new \RuntimeException($exceptionMessage, 0, new \LogicException('inner mysql://u:canary-inner@h/d?x=canary-query'))],
        );

        $result = new RedactSensitiveDataProcessor()($record);

        self::assertSame('Uncaught PHP Exception RuntimeException: "[redacted]" at X.php line 3 while loading /a?token=[redacted]', $result->message);

        foreach (['canary-password', 'canary-token', 'canary-inner', 'canary-query'] as $secret) {
            self::assertStringNotContainsString($secret, $result->message . json_encode($result->context));
        }
    }

    #[DataProvider('sensitiveKeys')]
    public function testSensitiveKeysAreRedactedInContextAndExtra(string $key): void
    {
        $record = $this->record(context: [$key => 'canary-value', 'requestId' => 'abc'], extra: [$key => 'canary-extra']);

        $result = new RedactSensitiveDataProcessor()($record);

        self::assertSame([$key => '[redacted]', 'requestId' => 'abc'], $result->context);
        self::assertSame([$key => '[redacted]'], $result->extra);
    }

    public function testNestedKeysAreRedactedRecursively(): void
    {
        $record = $this->record(context: [
            'request' => ['headers' => ['Cookie' => 'canary-cookie', 'accept' => 'application/json'], 'list' => [['token' => 'canary-token', 'name' => 'canary-name', 'id' => 7]]],
        ]);

        $result = new RedactSensitiveDataProcessor()($record);

        self::assertSame([
            'request' => ['headers' => ['Cookie' => '[redacted]', 'accept' => 'application/json'], 'list' => [['token' => '[redacted]', 'name' => '[redacted]', 'id' => 7]]],
        ], $result->context);
    }

    public function testSensitiveArrayValueIsReplacedAsAWhole(): void
    {
        $result = new RedactSensitiveDataProcessor()($this->record(context: ['body' => ['text' => 'canary-text']]));

        self::assertSame(['body' => '[redacted]'], $result->context);
    }

    public function testLogMessageTextAndOtherRecordFieldsAreKept(): void
    {
        $record = $this->record(message: 'Contact form delivered.', context: ['password' => 'canary'], extra: []);

        $result = new RedactSensitiveDataProcessor()($record);

        self::assertSame('Contact form delivered.', $result->message);
        self::assertSame('app', $result->channel);
        self::assertSame(Level::Warning, $result->level);
    }

    public function testNonSensitiveKeysAndListsStayUntouched(): void
    {
        $context = ['requestId' => 'abc', 'userId' => 42, 'result' => 'ok', 'durationMs' => 1.5, 'tags' => ['a', 'b'], 'optional' => null];

        $result = new RedactSensitiveDataProcessor()($this->record(context: $context));

        self::assertSame($context, $result->context);
    }

    public function testThrowableIsReplacedByASummaryWithoutMessageTraceOrPrevious(): void
    {
        $previous = new \LogicException('previous-canary-dsn');
        $exception = new \RuntimeException('outer-canary-dsn', 42, $previous);
        $record = $this->record(context: ['exception' => $exception, 'requestId' => 'abc'], extra: ['nested' => ['error' => $exception]]);

        $result = new RedactSensitiveDataProcessor()($record);

        $summary = ['class' => \RuntimeException::class, 'code' => 42, 'file' => basename(__FILE__), 'line' => $exception->getLine()];
        self::assertSame($summary, $result->context['exception']);
        self::assertSame('abc', $result->context['requestId']);
        self::assertSame(['nested' => ['error' => $summary]], $result->extra);
        $encoded = json_encode([$result->context, $result->extra], \JSON_THROW_ON_ERROR);
        self::assertStringNotContainsString('canary', $encoded);
        self::assertStringNotContainsString('trace', $encoded);
    }

    public function testExceptionMessagesAreRemovedFromTheMessageText(): void
    {
        $previous = new \LogicException('previous-canary');
        $exception = new \RuntimeException('outer-canary wraps previous-canary', 0, $previous);
        $message = 'Uncaught PHP Exception RuntimeException: "outer-canary wraps previous-canary" at x.php line 3, caused by "previous-canary"';

        $result = new RedactSensitiveDataProcessor()($this->record(message: $message, context: ['exception' => $exception]));

        self::assertSame('Uncaught PHP Exception RuntimeException: "[redacted]" at x.php line 3, caused by "[redacted]"', $result->message);
    }

    public function testExceptionUnderASensitiveKeyStillHasItsMessageRemoved(): void
    {
        $record = $this->record(message: 'Failed: secret-canary', context: ['message' => new \RuntimeException('secret-canary')]);

        $result = new RedactSensitiveDataProcessor()($record);

        self::assertSame(['message' => '[redacted]'], $result->context);
        self::assertSame('Failed: [redacted]', $result->message);
    }

    public function testMessageTextWithoutExceptionsIsNotChanged(): void
    {
        $result = new RedactSensitiveDataProcessor()($this->record(message: 'Plain text with RuntimeException', context: ['exception' => new \RuntimeException('')]));

        self::assertSame('Plain text with RuntimeException', $result->message);
    }

    public function testOtherObjectsAreReducedToTheirClassName(): void
    {
        $object = new class() {
            public string $secret = 'object-canary';
        };
        $record = $this->record(context: ['request' => $object, 'list' => [$object]], extra: ['when' => new \DateTimeImmutable()]);

        $result = new RedactSensitiveDataProcessor()($record);

        self::assertSame(['request' => '[object ' . $object::class . ']', 'list' => ['[object ' . $object::class . ']']], $result->context);
        self::assertSame(['when' => '[object DateTimeImmutable]'], $result->extra);
        self::assertStringNotContainsString('object-canary', json_encode([$result->context, $result->extra], \JSON_THROW_ON_ERROR));
    }

    /**
     * @param array<string, mixed> $context
     * @param array<string, mixed> $extra
     */
    private function record(string $message = 'Something happened.', array $context = [], array $extra = []): LogRecord
    {
        return new LogRecord(new \DateTimeImmutable('2026-10-25T10:00:00+00:00'), 'app', Level::Warning, $message, $context, $extra);
    }
}
