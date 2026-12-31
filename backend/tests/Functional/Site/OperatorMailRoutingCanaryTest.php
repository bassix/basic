<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Site\Application\GetOperatorMailRouting;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\DoctrineSiteRepository;
use App\Tests\Support\CanaryOperator;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;

/**
 * R-95-07 and R-95-60 for the routing read model: every value OperatorMailRouting returns is a canary, and none of
 * them appears in the public API, the OpenAPI document or the log records of full requests (plain, reversed, Base64).
 */
#[Group('critical')]
final class OperatorMailRoutingCanaryTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testRoutingValuesLeaveTheServerThroughNoPublicChannel(): void
    {
        $client = self::createClient();
        $canary = CanaryOperator::create();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Site', 'en', ['en'], 'Europe/Berlin'));
        $em->flush();

        // The query has no consumer yet (step 31 intents), so the compiled container drops it: build it like the container would.
        $routing = (new GetOperatorMailRouting(new DoctrineSiteRepository($em, self::getContainer()->get(\App\Core\Shared\Application\ModuleSettings::class)), MailConfiguration::fromEnvironment($_SERVER, 'test')))();
        self::assertNotNull($routing);
        $values = [$routing->fromAddress, $routing->bounceAddress, $routing->publicReplyAddress, ...$routing->contactRecipients, ...$routing->systemRecipients, ...$routing->moderationRecipients];
        self::assertCount(6, $values);
        self::assertSame($canary->operator->contactRecipients, $routing->contactRecipients);

        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $channels = [];

        foreach (['/api/operator', '/api/site', '/api/health', '/api/operator?fields=fromAddress'] as $url) {
            $response = $client->request('GET', $url, ['headers' => ['Accept' => 'application/json']]);
            self::assertSame(200, $response->getStatusCode());
            $channels[] = json_encode($response->getHeaders(false)) . $response->getContent();
        }

        foreach ($handler->getRecords() as $record) {
            $channels[] = $record->message . json_encode([$record->context, $record->extra]);
        }
        $openApi = file_get_contents(self::$kernel?->getProjectDir() . '/../docs/api/openapi.json');
        self::assertIsString($openApi);
        $channels[] = $openApi;
        $all = implode("\n", $channels);
        self::assertStringNotContainsString('OperatorMailRouting', $all, 'The read model is no API resource.');

        foreach ($values as $value) {
            foreach (CanaryOperator::variants($value) as $variant) {
                self::assertStringNotContainsString($variant, $all, 'A routing value leaked: ' . $value);
            }
        }
    }
}
