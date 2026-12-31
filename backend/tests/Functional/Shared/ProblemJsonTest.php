<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\ProbeFailureController;
use App\Tests\Support\ProbeKernel;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

#[Group('critical')]
final class ProblemJsonTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testUnknownApiRouteAnswersProblemJson404(): void
    {
        $client = self::createClient();
        $response = $client->request('GET', '/api/does-not-exist', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(404);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertSame(
            ['type' => 'about:blank', 'title' => 'Not Found', 'status' => 404, 'detail' => 'The requested resource was not found.'],
            $response->toArray(false),
        );
    }

    public function testUnhandledExceptionAnswersGenericProblemJson500WithoutLeaks(): void
    {
        $client = self::createClient();
        $response = $client->request('GET', ProbeKernel::ROUTE_FAILURE, ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(500);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertSame(
            ['type' => 'about:blank', 'title' => 'Internal Server Error', 'status' => 500, 'detail' => 'An internal error occurred. Please try again later.'],
            $response->toArray(false),
        );

        $body = $response->getContent(false);

        foreach ([ProbeFailureController::SECRET, 'hunter2', 'RuntimeException', 'ProbeFailureController', '.php', 'trace'] as $leak) {
            self::assertStringNotContainsString($leak, $body);
        }
    }

    public function testHttpExceptionKeepsStatusAndHeadersButNotItsText(): void
    {
        $client = self::createClient();
        $response = $client->request('GET', ProbeKernel::ROUTE_THROTTLED, ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(429);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertResponseHeaderSame('retry-after', '60');
        self::assertSame(
            ['type' => 'about:blank', 'title' => 'Too Many Requests', 'status' => 429, 'detail' => 'Too many requests. Please try again later.'],
            $response->toArray(false),
        );
        self::assertStringNotContainsString('throttle-secret-message', $response->getContent(false));
    }

    public function testRoutesOutsideApiAreLeftToSymfony(): void
    {
        $client = self::createClient();
        $client->request('GET', '/does-not-exist', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(404);
        self::assertResponseHeaderSame('content-type', 'application/json');
    }

    /**
     * @param array<mixed> $options
     */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }
}
