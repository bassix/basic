<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\FormTokenHelpers;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class FormTokenTest extends ApiTestCase
{
    use FormTokenHelpers;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testContactFormTokenIsIssuedSignedAndNeverCached(): void
    {
        $response = self::createClient()->request('GET', '/api/forms/token?form=contact', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(200);
        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        self::assertResponseHeaderSame('content-type', 'application/json');
        self::assertFalse($response->getHeaders()['etag'] ?? false);
        $body = $response->toArray();

        self::assertSame(['ts0', 'ts', 'nonce', 'sig'], array_keys($body));
        self::assertSame($body['ts'], $body['ts0']);
        self::assertSame(self::now(), $body['ts']);
        self::assertMatchesRegularExpression('/^[0-9a-f]{32}$/D', $body['nonce']);
        self::assertLessThan(10 ** 16, $body['ts']);
        self::assertSame(self::sign($body['ts0'], $body['ts'], $body['nonce']), $body['sig']);
    }

    #[\PHPUnit\Framework\Attributes\TestWith(['login'])]
    #[\PHPUnit\Framework\Attributes\TestWith(['comment'])]
    #[\PHPUnit\Framework\Attributes\TestWith(['forgot'])]
    #[\PHPUnit\Framework\Attributes\TestWith(['reset'])]
    #[\PHPUnit\Framework\Attributes\TestWith(['invite'])]
    public function testSignInFormTokensAreIssuedSignedForTheirPurposeAndNeverCached(string $form): void
    {
        $response = self::createClient()->request('GET', '/api/forms/token?form=' . $form, ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(200);
        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        $body = $response->toArray();

        self::assertSame(['ts0', 'ts', 'nonce', 'sig'], array_keys($body));
        self::assertSame(self::now(), $body['ts0']);
        self::assertSame(self::sign($body['ts0'], $body['ts'], $body['nonce'], $form), $body['sig']);
        self::assertNotSame(self::sign($body['ts0'], $body['ts'], $body['nonce']), $body['sig']);

        $old = self::forge(self::now() - 3600, self::now() - 3600, $form);
        $refreshed = self::createClient()->request('GET', '/api/forms/token?' . http_build_query(['form' => $form] + $old), ['headers' => ['Accept' => 'application/json']])->toArray();
        self::assertSame($old['ts0'], $refreshed['ts0']);
    }

    public function testIssuancesInTheSameSecondAreDistinct(): void
    {
        $client = self::createClient();
        $client->disableReboot();
        $tokens = [];

        for ($i = 0; $i < 20; ++$i) {
            $tokens[] = $client->request('GET', '/api/forms/token?form=contact', ['headers' => ['Accept' => 'application/json']])->toArray();
        }

        self::assertCount(20, array_unique(array_column($tokens, 'sig')));
        self::assertCount(20, array_unique(array_column($tokens, 'nonce')));
    }

    public function testTs0SurvivesARefreshWithTheOldTokenWhileItIsYoungerThan24Hours(): void
    {
        $client = self::createClient();
        $old = self::forge(self::now() - 7200, self::now() - 7100);
        $kept = $client->request('GET', '/api/forms/token?' . http_build_query(['form' => 'contact'] + $old), ['headers' => ['Accept' => 'application/json']])->toArray();
        $tooOld = $client->request('GET', '/api/forms/token?' . http_build_query(['form' => 'contact'] + self::forge(self::now() - 90000, self::now() - 90000)), ['headers' => ['Accept' => 'application/json']])->toArray();
        $forged = $client->request('GET', '/api/forms/token?' . http_build_query(['form' => 'contact', 'ts0' => (self::now() - 100), 'ts' => (self::now() - 50), 'nonce' => str_repeat('f', 32), 'sig' => str_repeat('0', 64)]), ['headers' => ['Accept' => 'application/json']])->toArray();

        self::assertSame($old['ts0'], $kept['ts0']);
        self::assertNotSame($old['nonce'], $kept['nonce']);
        self::assertSame(self::now(), $kept['ts']);
        self::assertSame(self::now(), $tooOld['ts0']);
        self::assertSame(self::now(), $forged['ts0']);
    }

    public function testARefreshAt61And121MinutesKeepsTs0AndIssuesAFreshTs(): void
    {
        $client = self::createClient();
        $client->disableReboot();

        foreach ([3660, 7260] as $age) {
            $old = self::forge(self::now() - $age, self::now() - $age);
            $fresh = $client->request('GET', '/api/forms/token?' . http_build_query(['form' => 'contact'] + $old), ['headers' => ['Accept' => 'application/json']])->toArray();

            self::assertSame($old['ts0'], $fresh['ts0'], (string) $age);
            self::assertSame(self::now(), $fresh['ts']);
            self::assertNotSame($old['nonce'], $fresh['nonce']);
            self::assertSame(self::sign($fresh['ts0'], $fresh['ts'], $fresh['nonce']), $fresh['sig']);
        }
    }

    /**
     * @param array<string, mixed> $query
     */
    #[\PHPUnit\Framework\Attributes\DataProvider('refusedQueries')]
    public function testRefusedRequestsAnswerAGenericProblemWithoutEchoingTheInput(array $query, string $code): void
    {
        $response = self::createClient()->request('GET', '/api/forms/token?' . http_build_query($query), ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(422);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        self::assertSame(['type' => 'about:blank', 'title' => 'Unprocessable Content', 'status' => 422, 'detail' => 'The request could not be processed.', 'code' => $code], $response->toArray(false));
    }

    /** @return iterable<string, array{array<string, mixed>, string}> */
    public static function refusedQueries(): iterable
    {
        foreach (['contact-reveal', 'unknown-form', 'Contact', 'LOGIN', '', 'contact%00', 'login%00'] as $form) {
            yield 'form "' . $form . '"' => [['form' => $form], 'unsupported_form'];
        }

        yield 'no form' => [[], 'unsupported_form'];

        yield 'form array' => [['form' => ['contact']], 'unsupported_form'];

        yield 'sig array' => [['form' => 'contact', 'ts0' => '1', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => ['x']], 'token_invalid'];

        yield 'missing nonce' => [['form' => 'contact', 'ts0' => '1', 'ts' => '1', 'sig' => str_repeat('a', 64)], 'token_invalid'];

        yield 'partial token' => [['form' => 'contact', 'ts0' => '1000'], 'token_invalid'];

        yield 'non digit ts' => [['form' => 'contact', 'ts0' => '10x', 'ts' => '1', 'nonce' => str_repeat('b', 32), 'sig' => str_repeat('a', 64)], 'token_invalid'];

        yield 'unknown parameter' => [['form' => 'contact', 'debug' => '1'], 'invalid_request'];
    }

    public function testOtherMethodsAreNotAllowedAndNotCached(): void
    {
        $client = self::createClient();

        foreach (['POST', 'PUT', 'DELETE', 'PATCH'] as $method) {
            $response = $client->request($method, '/api/forms/token?form=contact', ['headers' => ['Accept' => 'application/json']]);
            self::assertResponseStatusCodeSame(405);
            self::assertResponseHeaderSame('cache-control', 'no-store, private');
            self::assertArrayNotHasKey('sig', $response->toArray(false));
        }
    }
}
