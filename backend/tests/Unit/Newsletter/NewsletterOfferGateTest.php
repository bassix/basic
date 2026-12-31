<?php

declare(strict_types=1);

namespace App\Tests\Unit\Newsletter;

use App\Core\Newsletter\Presentation\Api\NewsletterOfferGate;
use App\Core\Shared\Application\NewsletterAvailability;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\HttpKernelInterface;

#[Group('critical')]
final class NewsletterOfferGateTest extends TestCase
{
    /** @return iterable<string, array{string, string, int, bool}> */
    public static function requests(): iterable
    {
        foreach (['/api/newsletter/subscribe', '/api/newsletter/%73ubscribe'] as $path) {
            yield $path => ['POST', $path, HttpKernelInterface::MAIN_REQUEST, true];
        }

        foreach (['GET', 'HEAD'] as $method) {
            yield $method . ' lists' => [$method, '/api/newsletter/lists', HttpKernelInterface::MAIN_REQUEST, true];
        }

        foreach (['confirm', 'preferences', 'preferences/read', 'unsubscribe'] as $path) {
            yield $path => ['POST', '/api/newsletter/' . $path, HttpKernelInterface::MAIN_REQUEST, false];
        }

        yield 'one-click' => ['POST', '/newsletter/unsubscribe/token', HttpKernelInterface::MAIN_REQUEST, false];

        yield 'unrelated' => ['POST', '/api/contact', HttpKernelInterface::MAIN_REQUEST, false];

        yield 'wrong method' => ['GET', '/api/newsletter/subscribe', HttpKernelInterface::MAIN_REQUEST, false];

        yield 'neighbour path' => ['POST', '/api/newsletter/subscribe-extra', HttpKernelInterface::MAIN_REQUEST, false];

        yield 'subrequest' => ['POST', '/api/newsletter/subscribe', HttpKernelInterface::SUB_REQUEST, false];
    }

    #[DataProvider('requests')]
    public function testOnlyPublicIntakeChecksAvailability(string $method, string $path, int $type, bool $gated): void
    {
        $availability = $this->createMock(NewsletterAvailability::class);
        $availability->expects($gated ? self::once() : self::never())->method('canSend')->willReturn(false);
        $event = new RequestEvent(self::createStub(HttpKernelInterface::class), Request::create($path, $method), $type);

        if ($gated) {
            $this->expectException(NotFoundHttpException::class);
        }
        new NewsletterOfferGate($availability)($event);
        self::assertNull($event->getResponse());
    }

    public function testAWorkingOfferContinuesToRouting(): void
    {
        $availability = $this->createMock(NewsletterAvailability::class);
        $availability->expects(self::once())->method('canSend')->willReturn(true);
        $event = new RequestEvent(self::createStub(HttpKernelInterface::class), Request::create('/api/newsletter/subscribe', 'POST'), HttpKernelInterface::MAIN_REQUEST);
        new NewsletterOfferGate($availability)($event);
        self::assertNull($event->getResponse());
    }
}
