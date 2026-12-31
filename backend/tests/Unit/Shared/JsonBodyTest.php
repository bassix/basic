<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\HttpException;

#[Group('critical')]
final class JsonBodyTest extends TestCase
{
    public function testOnlyTheOuterObjectBecomesAFieldMap(): void
    {
        $raw = '{"for":{"0":"billing"},"rows":[{}],"lists":[],"text":"é"}';
        $body = JsonBody::object(new Request(content: $raw), \strlen($raw));
        self::assertInstanceOf(\stdClass::class, $body['for']);
        self::assertInstanceOf(\stdClass::class, $body['rows'][0]);
        self::assertSame([], $body['lists']);
        self::assertSame('é', $body['text']);
    }

    public function testANulAtTheStartOfAKeyKeepsTheRoutePolicyAndNeverChangesAValue(): void
    {
        $request = new Request(content: '{"\u0000version":1,"for":{"0":"billing"},"text":"\u0000value"}');
        $body = JsonBody::object($request);
        self::assertArrayNotHasKey('version', $body);
        self::assertSame("\0value", $body['text']);
        self::assertInstanceOf(\stdClass::class, $body['for']);

        $this->expectException(\Symfony\Component\HttpKernel\Exception\BadRequestHttpException::class);
        JsonBody::object($request, strictNames: true);
    }

    public function testLoginLeavesTopLevelListsToCredentialChecks(): void
    {
        self::assertSame([], JsonBody::objectOrList(new Request(content: '[]'), 2));
    }

    public function testAnUnknownMemberEvenWithNullIsRefused(): void
    {
        try {
            JsonBody::object(new Request(content: '{"\u0000other":null}'), members: ['for']);
            self::fail('An unknown field passed.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::InvalidRequest, $error->reason);
        }
    }

    /** @return iterable<string, array{string, int, int}> */
    public static function invalidBodies(): iterable
    {
        yield 'top level list' => ['[]', 2, 400];

        yield 'broken JSON' => ['{', 1, 400];

        yield 'invalid UTF-8' => ["{\"text\":\"\xFF\"}", 20, 400];

        yield 'depth' => ['{"a":[[[]]]}', 20, 400];

        yield 'bytes before syntax' => ['é', 1, 413];
    }

    #[DataProvider('invalidBodies')]
    public function testBodyLimits(string $raw, int $limit, int $status): void
    {
        try {
            JsonBody::object(new Request(content: $raw), $limit);
            self::fail('Invalid body passed.');
        } catch (HttpException $error) {
            self::assertSame($status, $error->getStatusCode());
        }
    }

    public function testMediaTypeComesBeforeTheSizeCheck(): void
    {
        $this->expectException(\Symfony\Component\HttpKernel\Exception\UnsupportedMediaTypeHttpException::class);
        JsonBody::object(new Request(content: '{}'), 1, requireJson: true);
    }
}
