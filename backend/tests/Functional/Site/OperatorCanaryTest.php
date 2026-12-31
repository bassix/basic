<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\MaskedParts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\LoggerInterface;

/**
 * Canary matrix subset of R-95-60 for the site and operator read model: a unique canary in every operator field, then
 * every channel this package produces (API responses and headers, error bodies, OpenAPI document, log records) is
 * searched for each hidden canary, reversed, Base64-encoded and reversed-Base64-encoded. Allowed fields must be present.
 * The stored retention days stay hidden; the timezone is public (#122). Of the legal switches only `legal.templateNotice`
 * and `legal.terms` are public, under these names. The public contact values are hidden canaries as plain text and
 * appear only as `MaskedContact` parts, which decode to the canary value (R-95-03, positive check); the website is
 * public plain text.
 */
#[Group('critical')]
final class OperatorCanaryTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testHiddenCanariesAppearInNoChannelAndAllowedFieldsArePresent(): void
    {
        $client = self::createClient();
        $canary = CanaryOperator::create(developer: true);
        $siteName = 'canary-siteName-' . bin2hex(random_bytes(4));
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings($siteName, 'en', ['en', 'de'], 'Pacific/Chatham', legalTerms: true, legalShowTemplateNotice: true, legalRetentionDays: 3111));
        $em->flush();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        $channels = [];
        $operatorBodies = [];
        $siteBodies = [];
        $request = static function (string $method, string $url, array $headers = []) use ($client, $handler, &$channels, &$operatorBodies, &$siteBodies): int {
            $response = $client->request($method, $url, ['headers' => $headers + ['Accept' => 'application/json']]);
            $status = $response->getStatusCode();
            $channels[] = $method . ' ' . $url . ' ' . $status . "\n" . json_encode($response->getHeaders(false)) . "\n" . $response->getContent(false);

            if (200 === $status) {
                'operator' === explode('?', basename($url))[0] ? $operatorBodies[] = $response->getContent() : $siteBodies[] = $response->getContent();
            }

            foreach ($handler->getRecords() as $record) {
                $channels[] = 'log ' . $record->message . json_encode([$record->context, $record->extra]);
            }
            $handler->clear();

            return $status;
        };

        self::assertSame(200, $request('GET', '/api/operator'));
        self::assertSame(200, $request('GET', '/api/operator', ['Accept-Language' => 'de']));
        self::assertSame(200, $request('GET', '/api/operator?kind=email&fields=fromAddress&groups[]=admin'));
        self::assertSame(200, $request('GET', '/api/site', ['Accept-Language' => 'xx']));
        self::assertSame(405, $request('POST', '/api/operator'));
        self::assertSame(406, $request('GET', '/api/operator', ['Accept' => 'text/html']));
        self::assertSame(404, $request('GET', '/api/does-not-exist'));
        // the removed contact reveal (R-95-03) is an unknown route
        self::assertSame(404, $request('GET', '/api/operator/contact?kind=email'));

        // An error body and a log line while internal data exists: the missing settings row answers 404 and logs.
        $em->remove($em->getRepository(Settings::class)->findOneBy([]) ?? throw new \LogicException('Settings missing.'));
        $em->flush();
        self::assertSame(404, $request('GET', '/api/site'));

        // A careless log call with the entity must not carry fields into the log (object reduced to its class).
        $logger = self::getContainer()->get('logger');
        self::assertInstanceOf(LoggerInterface::class, $logger);
        $logger->warning('Operator loaded.', ['operator' => $canary->operator, 'exception' => new \RuntimeException($canary->hidden[0])]);

        foreach ($handler->getRecords() as $record) {
            $channels[] = 'log ' . $record->message . json_encode([$record->context, $record->extra]);
        }
        $openApi = file_get_contents(self::$kernel?->getProjectDir() . '/../docs/api/openapi.json');
        self::assertIsString($openApi);
        $channels[] = $openApi;
        $all = implode("\n", $channels);

        self::assertGreaterThan(10, count($channels));

        foreach ($canary->hidden as $hidden) {
            foreach (CanaryOperator::variants($hidden) as $variant) {
                self::assertStringNotContainsString($variant, $all, 'A hidden canary leaked: ' . $hidden);
            }
        }

        foreach ($canary->visible as $visible) {
            self::assertStringContainsString($visible, $operatorBodies[0], 'An allowed field is missing: ' . $visible);
        }

        // Positive: the encoded parts of every public contact decode to the canary value, in every operator answer.
        foreach ($operatorBodies as $body) {
            $data = json_decode($body, true, flags: \JSON_THROW_ON_ERROR);
            self::assertSame(array_keys($canary->contacts), array_keys($data['contacts']));

            foreach ($canary->contacts as $kind => $value) {
                self::assertSame($kind, $data['contacts'][$kind]['kind']);
                self::assertSame($value, MaskedParts::decode($data['contacts'][$kind]['parts']), 'The parts of ' . $kind . ' must decode to the canary.');
            }
            self::assertSame($canary->operator->website, $data['website']);
            self::assertSame(['company', 'street', 'postalCode', 'city', 'countryCode', 'phone', 'email', 'url'], array_keys($data['developer']));
            self::assertSame('phone', $data['developer']['phone']['kind']);
            self::assertSame('email', $data['developer']['email']['kind']);
            self::assertSame($canary->operator->developerPhone, MaskedParts::decode($data['developer']['phone']['parts']));
            self::assertSame($canary->operator->developerEmail, MaskedParts::decode($data['developer']['email']['parts']));
            self::assertArrayNotHasKey('id', $data);
        }
        self::assertStringContainsString($siteName, $siteBodies[0]);
        self::assertSame('Pacific/Chatham', json_decode($siteBodies[0], true, flags: JSON_THROW_ON_ERROR)['timezone']);
        self::assertSame(['templateNotice' => true, 'terms' => true], json_decode($siteBodies[0], true, flags: JSON_THROW_ON_ERROR)['legal']);

        // Stored but not public: the retention days and the internal property names of the settings. The string canaries are
        // substrings; the number canary counts only as a whole token, because random hex (canary-…-9f3111ab) contains
        // it by chance about once in a few thousand runs (#251). Every message names the field and the response.
        $wholeToken = static fn (string $variant): string => '/(?<![0-9A-Za-z])' . preg_quote($variant, '/') . '(?![0-9A-Za-z])/';
        $settings = ['legalRetentionDays' => '3111', 'legalTerms' => 'legalTerms', 'legalRetentionDays (key)' => 'legalRetentionDays'];

        foreach ($channels as $channel) {
            $label = substr($channel, 0, strcspn($channel, "\n"));

            foreach ($settings as $field => $hidden) {
                foreach (CanaryOperator::variants($hidden) as $variant) {
                    $message = 'A hidden setting leaked: ' . $field . ' (' . $hidden . ') in ' . $label;

                    if ('3111' === $hidden) {
                        self::assertDoesNotMatchRegularExpression($wholeToken($variant), $channel, $message);
                    } else {
                        self::assertStringNotContainsString($variant, $channel, $message);
                    }
                }
            }
        }

        // Negative self-check of the whole-token rule: hex noise around the digits does not count, the real value does.
        self::assertDoesNotMatchRegularExpression($wholeToken('3111'), '"x":"canary-a-9f3111ab"');
        self::assertMatchesRegularExpression($wholeToken('3111'), '"retentionDays":3111');
    }
}
