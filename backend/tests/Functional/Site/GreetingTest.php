<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Domain\GreetingName;
use App\Core\Site\Domain\GreetingNameEntry;
use App\Core\Site\Infrastructure\Persistence\GreetingNameSeeder;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class GreetingTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testSeededEndpointReturnsOnlyANameWithoutCachingOrMutation(): void
    {
        $client = self::createClient();
        self::getContainer()->get(GreetingNameSeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $before = $em->getRepository(GreetingNameEntry::class)->count([]);
        $response = $client->request('GET', '/api/greeting', ['headers' => ['Accept' => 'application/json']]);
        self::assertResponseStatusCodeSame(200);
        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        $data = $response->toArray();
        self::assertSame(['name'], array_keys($data));
        self::assertIsString($data['name']);
        self::assertGreaterThan(0, mb_strlen($data['name']));
        self::assertLessThanOrEqual(12, mb_strlen($data['name']));
        self::assertSame($before, $em->getRepository(GreetingNameEntry::class)->count([]));
    }

    public function testSinglePersistedNameIsReturnedWithoutInternalFields(): void
    {
        $client = self::createClient();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist(new GreetingNameEntry(Uuid::v7()->toRfc4122(), new GreetingName('Canary83')));
        $em->flush();
        $response = $client->request('GET', '/api/greeting', ['headers' => ['Accept' => 'application/json']]);
        self::assertResponseStatusCodeSame(200);
        self::assertSame(['name' => 'Canary83'], $response->toArray());
        self::assertResponseNotHasHeader('etag');
    }

    public function testEmptyListReturnsProblemJson404(): void
    {
        $response = self::createClient()->request('GET', '/api/greeting', ['headers' => ['Accept' => 'application/json']]);
        self::assertResponseStatusCodeSame(404);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        $data = $response->toArray(false);
        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        self::assertSame(['type' => 'about:blank', 'title' => 'Not Found', 'status' => 404, 'detail' => 'The requested resource was not found.'], $data);
    }

    public function testUnsupportedFormatReturnsAGenericErrorWithoutTrace(): void
    {
        $response = self::createClient()->request('GET', '/api/greeting', ['headers' => ['Accept' => 'text/html']]);
        self::assertResponseStatusCodeSame(406);
        $data = $response->toArray(false);
        self::assertSame(['type', 'title', 'status', 'detail'], array_keys($data));
        self::assertStringNotContainsString('text/html', $response->getContent(false));
    }

    public function testWritesAreNotAllowed(): void
    {
        $response = self::createClient()->request('POST', '/api/greeting', ['json' => ['name' => 'Unwanted']]);
        self::assertResponseStatusCodeSame(405);
        self::assertSame(405, $response->toArray(false)['status']);
        self::assertSame(0, self::getContainer()->get(EntityManagerInterface::class)->getRepository(GreetingNameEntry::class)->count([]));
    }
}
