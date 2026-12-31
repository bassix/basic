<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Presentation\Web\ContactPageHeadersListener;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;

/** R-95-33 on every adapter answer, HSTS only on HTTPS in prod (R-94-02), a page's own nonce CSP kept, other paths untouched. */
#[Group('critical')]
final class ContactPageHeadersListenerTest extends TestCase
{
    public function testHstsOnlyOnHttpsInProd(): void
    {
        $cases = [
            ['prod', 'https://example.org/contact', true],
            ['prod', 'http://example.org/contact', false],
            ['dev', 'https://localhost/contact/thanks', false],
        ];

        foreach ($cases as [$environment, $uri, $hsts]) {
            $response = $this->dispatch($environment, $uri, new Response('', 405));
            self::assertSame($hsts ? 'max-age=31536000; includeSubDomains' : null, $response->headers->get('Strict-Transport-Security'), $uri);
            self::assertSame('nosniff', $response->headers->get('X-Content-Type-Options'));
            self::assertSame('DENY', $response->headers->get('X-Frame-Options'));
            self::assertSame(ContactPageHeadersListener::CLOSED_CSP, $response->headers->get('Content-Security-Policy'));
            self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
        }
    }

    public function testAPageKeepsItsNonceAndOtherPathsAreUntouched(): void
    {
        $page = new Response('', 422, ['Content-Security-Policy' => "default-src 'none'; style-src 'nonce-abc'"]);
        self::assertSame("default-src 'none'; style-src 'nonce-abc'", $this->dispatch('prod', 'https://example.org/contact', $page)->headers->get('Content-Security-Policy'));

        $other = $this->dispatch('prod', 'https://example.org/en/contact', new Response());
        self::assertFalse($other->headers->has('X-Frame-Options'));
        self::assertFalse($other->headers->has('Strict-Transport-Security'));
    }

    private function dispatch(string $environment, string $uri, Response $response): Response
    {
        $kernel = self::createStub(HttpKernelInterface::class);
        new ContactPageHeadersListener($environment)(new ResponseEvent($kernel, Request::create($uri), HttpKernelInterface::MAIN_REQUEST, $response));

        return $response;
    }
}
