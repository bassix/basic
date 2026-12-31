<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Api;

use App\Core\Shared\Presentation\Api\OriginRefusedException;
use App\Core\Shared\Presentation\Api\PublicOrigin;
use App\Core\Shared\Presentation\Api\SameOriginMutationListener;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\HttpKernelInterface;

#[Group('critical')]
final class SameOriginMutationListenerTest extends TestCase
{
    /** @return iterable<string, array{string, string, string, string, bool}> */
    public static function origins(): iterable
    {
        // public base URL, trusted origins, URL the request arrived at, Origin header, passes
        yield 'public origin' => ['http://localhost:10200', '', 'http://localhost:10200/api/login', 'http://localhost:10200', true];

        yield 'invalid configuration blocks trusted origins' => ['https://a/', 'https://b', 'https://b/api/login', 'https://b', false];

        yield 'trusted origin keeps case handling' => ['https://a', ' https://B:443/ ', 'https://b/api/login', 'HTTPS://B', true];

        yield 'trusted Caddy origin' => ['http://localhost:10200', 'https://localhost:10210', 'https://localhost:10210/api/login', 'https://localhost:10210', true];

        yield 'trusted list with spaces and empty entries' => ['https://example.com', ' , https://a.example ,, http://localhost:10200 ', 'http://localhost:10200/api/login', 'http://localhost:10200', true];

        yield 'Caddy origin without being trusted' => ['http://localhost:10200', '', 'https://localhost:10210/api/login', 'https://localhost:10210', false];

        yield 'other port, own origin of the request' => ['http://localhost:10200', 'https://localhost:10210', 'http://localhost:10999/api/login', 'http://localhost:10999', false];

        yield 'other scheme, own origin of the request' => ['https://example.com', '', 'http://example.com/api/login', 'http://example.com', false];

        yield 'public base URL with path and default port' => ['https://Example.com:443/de/', '', 'https://example.com/api/admin/x', 'https://example.com', false];

        yield 'uppercase origin' => ['https://example.com', '', 'https://example.com/api/admin/x', 'HTTPS://EXAMPLE.COM', false];

        yield 'sibling subdomain with its own origin' => ['https://example.com', '', 'https://admin.example.com/api/admin/x', 'https://admin.example.com', false];

        yield 'parent of the public host' => ['https://www.example.com', '', 'https://example.com/api/admin/x', 'https://example.com', false];

        yield 'origin with credentials' => ['https://example.com', '', 'https://example.com/api/admin/x', 'https://u:p@example.com', false];

        yield 'origin with a path' => ['https://example.com', '', 'https://example.com/api/admin/x', 'https://example.com/', false];

        yield 'non-http origin' => ['https://example.com', '', 'https://example.com/api/admin/x', 'file://example.com', false];

        yield 'invalid public base URL fails closed' => ['localhost', '', 'http://localhost/api/admin/x', 'http://localhost', false];
    }

    #[DataProvider('origins')]
    public function testOriginRule(string $public, string $trusted, string $url, string $origin, bool $passes): void
    {
        $request = Request::create($url, 'POST', server: ['HTTP_ORIGIN' => $origin, 'CONTENT_TYPE' => 'application/json']);

        if (!$passes) {
            $this->expectException(AccessDeniedHttpException::class);
        }

        new SameOriginMutationListener(new PublicOrigin($public), $trusted)(new RequestEvent(self::createStub(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST));
        self::assertTrue($passes);
    }

    public function testForeignAttachmentNamesOnlyTheConfiguredOrigin(): void
    {
        $request = Request::create('https://forged.example/api/contact/attachments', 'POST', server: [
            'HTTP_ORIGIN'           => 'https://forged.example',
            'CONTENT_TYPE'          => 'multipart/form-data; boundary=x',
            'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest',
        ]);
        $listener = new SameOriginMutationListener(new PublicOrigin('https://site.example'), 'https://second.example');

        try {
            $listener(new RequestEvent(self::createStub(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST));
            self::fail('A foreign upload must be refused.');
        } catch (OriginRefusedException $error) {
            self::assertSame('https://site.example', $error->publicOrigin);
        }
    }

    public function testInvalidConfigurationAlsoBlocksPublicMutation(): void
    {
        $request = Request::create('/api/contact', 'POST');
        $this->expectException(AccessDeniedHttpException::class);
        new SameOriginMutationListener(new PublicOrigin('https://a/'))(new RequestEvent(self::createStub(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST));
    }

    /** @return iterable<string, array{string, string}> */
    public static function unguarded(): iterable
    {
        yield 'public contact API' => ['POST', '/api/contact'];

        yield 'similar prefix' => ['POST', '/api/administrator'];

        yield 'similar login path' => ['POST', '/api/login-help'];

        yield 'safe method on a guarded path' => ['GET', '/api/admin/users'];

        yield 'preflight' => ['OPTIONS', '/api/admin/users'];
    }

    #[DataProvider('unguarded')]
    public function testOtherRequestsAreLeftAlone(string $method, string $path): void
    {
        $request = Request::create('http://localhost' . $path, $method, server: ['HTTP_ORIGIN' => 'https://evil.example', 'CONTENT_TYPE' => 'text/plain']);
        $event = new RequestEvent(self::createStub(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST);

        new SameOriginMutationListener(new PublicOrigin('http://localhost'))($event);
        self::assertFalse($event->hasResponse());
    }

    /** @return iterable<string, array{string}> */
    public static function guarded(): iterable
    {
        foreach (['/api/login', '/api/logout', '/api/me', '/api/me/change-password', '/api/invitations/accept', '/api/password/forgot', '/api/password/reset', '/api/admin', '/api/admin/users/1', '/api/%61dmin/x', '/api/me%2Fchange-password'] as $path) {
            yield $path => [$path];
        }
    }

    #[DataProvider('guarded')]
    public function testEverySessionBoundMutationIsGuarded(string $path): void
    {
        $request = Request::create('http://localhost' . $path, 'POST', server: ['HTTP_ORIGIN' => 'https://evil.example', 'CONTENT_TYPE' => 'application/json']);

        $this->expectException(AccessDeniedHttpException::class);
        new SameOriginMutationListener(new PublicOrigin('http://localhost'))(new RequestEvent(self::createStub(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST));
    }
}
