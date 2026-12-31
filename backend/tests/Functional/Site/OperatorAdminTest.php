<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\InitialMailRecipients;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Site\Application\GetOperatorMailRouting;
use App\Core\Site\Application\OperatorRecord;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Yaml\Yaml;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The operator for the admin (R-32-21, R-95-07, R-95-60): `GET/PUT /api/admin/operator`, the rule matrix and the legal
 * preview for `ROLE_ADMIN` only; every refusal and every public answer is free of the internal canaries.
 */
final class OperatorAdminTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string URL = '/api/admin/operator';

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTheAdminReadsEveryFieldWithoutStoreAndOthersGetNothing(): void
    {
        $canary = $this->stored();
        $client = $this->signedIn(Profile::Admin);

        $response = $client->request('GET', self::URL);

        self::assertSame(200, $response->getStatusCode());
        $this->assertNoStore($response);
        self::assertSame(OperatorRecord::FIELDS, array_keys($response->toArray()));
        self::assertSame($canary->operator->contactRecipients, $response->toArray()['contactRecipients']);
        self::assertSame($canary->operator->fromAddress, $response->toArray()['fromAddress']);

        foreach ([Profile::Editorial, Profile::Contact] as $profile) {
            $other = $this->signedIn($profile, $profile->name . '@example.org');

            foreach ([['GET', self::URL], ['GET', self::URL . '/rules'], ['PUT', self::URL], ['POST', '/api/admin/legal/preview']] as [$method, $url]) {
                $refused = $this->send($other, $method, $url, ['locale' => 'en', 'operator' => OperatorRecord::of($canary->operator)]);
                self::assertSame([403, self::FORBIDDEN], [$refused->getStatusCode(), $refused->getContent(false)], $profile->name . ' ' . $method . ' ' . $url);
            }
        }
        $anonymous = $this->client()->request('GET', self::URL);
        self::assertSame(401, $anonymous->getStatusCode());
        $this->assertNoCanary($canary, $anonymous->getContent(false));
    }

    public function testProductionEditKeepsEnvironmentTransport(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $rules = OperatorRules::fromFile(dirname(__DIR__, 3) . '/config/operator-rules.yaml');
        $initial = new InitialMailRecipients('contact@company.org', 'security@company.org');
        new OperatorSeeder($em, $rules, 'prod', 'prod', $initial)->seed();
        $client = $this->signedIn(Profile::Admin);
        $record = $client->request('GET', self::URL)->toArray();
        $record['city'] = 'Potsdam';
        $saved = $this->send($client, 'PUT', self::URL, $record);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $em->clear();
        self::assertSame($record, $client->request('GET', self::URL)->toArray());

        $mail = new MailConfiguration('smtp://mailer:1025', 'sender@company.org', 'bounce@company.org', 'reply@company.org', 600);
        $routing = (new GetOperatorMailRouting(self::getContainer()->get(SiteRepository::class), $mail))();
        self::assertNotNull($routing);
        self::assertSame([$mail->fromAddress, $mail->bounceAddress, $mail->publicReplyAddress], [$routing->fromAddress, $routing->bounceAddress, $routing->publicReplyAddress]);
    }

    public function testOnlyOperatorReadersReceiveMailWarningFieldNames(): void
    {
        $this->stored();
        $url = self::URL . '/mail-warnings';
        $admin = $this->signedIn(Profile::Admin);
        $response = $admin->request('GET', $url);
        self::assertSame(200, $response->getStatusCode());
        $this->assertNoStore($response);
        self::assertSame(['fields' => ['contactRecipients', 'systemRecipients', 'moderationRecipients', 'fromAddress', 'bounceAddress', 'publicReplyAddress']], $response->toArray());

        $record = $admin->request('GET', self::URL)->toArray();
        $record['contactRecipients'] = ['contact@company.org'];
        $record['systemRecipients'] = ['security@company.org'];
        $record['moderationRecipients'] = [];
        $record['fromAddress'] = 'sender@company.test';
        $record['bounceAddress'] = $record['publicReplyAddress'] = '';
        self::assertSame(200, $this->send($admin, 'PUT', self::URL, $record)->getStatusCode());
        self::assertSame(['fields' => ['moderationRecipients', 'fromAddress']], $admin->request('GET', $url)->toArray());
        $record['moderationRecipients'] = ['moderation@company.org'];
        $record['fromAddress'] = '';
        self::assertSame(200, $this->send($admin, 'PUT', self::URL, $record)->getStatusCode());
        self::assertSame(['fields' => []], $admin->request('GET', $url)->toArray());

        $other = $this->signedIn(Profile::Contact, 'contact@example.org')->request('GET', $url);
        self::assertSame([403, self::FORBIDDEN], [$other->getStatusCode(), $other->getContent(false)]);
        self::assertSame(401, $this->client()->request('GET', $url)->getStatusCode());
    }

    public function testAPutReplacesTheRecordAndThePublicViewShowsOnlyPublicFields(): void
    {
        $canary = $this->stored();
        $client = $this->signedIn(Profile::Admin);
        $record = [
            'developerCompany'     => '  Agency  ', 'developerStreet' => 'Studio street', 'developerPostalCode' => '12345', 'developerCity' => 'Berlin',
            'developerCountryCode' => 'de', 'developerPhone' => '+49 (30) 123 / 45-67', 'developerEmail' => 'credit@example.org', 'developerUrl' => 'https://agency.example.org',
            'city'                 => '  Potsdam  ', 'countryCode' => 'de', 'contactPerson' => ['sameAs' => 'owner'], 'owner' => ['name' => 'Rita Owner', 'email' => 'canary-new-owner@private.invalid', 'phone' => ''],
        ] + OperatorRecord::of($canary->operator);

        $saved = $this->send($client, 'PUT', self::URL, $record);

        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $this->assertNoStore($saved);
        self::assertSame(['Potsdam', 'DE', ['name' => 'Rita Owner', 'email' => 'canary-new-owner@private.invalid']], [$saved->toArray()['city'], $saved->toArray()['countryCode'], $saved->toArray()['owner']]);
        self::assertSame($saved->toArray(), $client->request('GET', self::URL)->toArray());
        self::assertSame('Agency', $saved->toArray()['developerCompany']);
        self::assertSame('DE', $saved->toArray()['developerCountryCode']);

        $public = $this->client()->request('GET', '/api/operator')->getContent();
        self::assertStringContainsString('"city":"Potsdam"', $public);
        self::assertStringContainsString('"contactPerson":"Rita Owner"', $public, 'sameAs follows the owner.');
        $this->assertNoCanary($canary, $public);
        self::assertStringNotContainsString('canary-new-owner', $public);
        $developer = json_decode($public, true, flags: \JSON_THROW_ON_ERROR)['developer'];
        self::assertSame('Agency', $developer['company']);
        self::assertSame('https://agency.example.org', $developer['url']);

        foreach (['phone' => $record['developerPhone'], 'email' => $record['developerEmail']] as $kind => $value) {
            self::assertSame($kind, $developer[$kind]['kind']);
            self::assertSame($value, \App\Tests\Support\MaskedParts::decode($developer[$kind]['parts']));
            self::assertStringNotContainsString($value, $public);
        }
        $partial = $this->send($client, 'PUT', self::URL, ['developerCompany' => ''] + $saved->toArray())->toArray();
        self::assertNull($partial['developerCompany']);
        self::assertSame($record['developerEmail'], $partial['developerEmail'], 'Clearing the company keeps the other members.');
        self::assertNull($this->client()->request('GET', '/api/operator')->toArray()['developer']);
        $empty = array_fill_keys(['developerCompany', 'developerStreet', 'developerPostalCode', 'developerCity', 'developerCountryCode', 'developerPhone', 'developerEmail', 'developerUrl'], '');
        $cleared = $this->send($client, 'PUT', self::URL, $empty + $saved->toArray())->toArray();
        self::assertSame(array_fill_keys(array_keys($empty), null), array_intersect_key($cleared, $empty));
        self::assertNull($this->client()->request('GET', '/api/operator')->toArray()['developer']);
    }

    /** @param array<string, mixed> $change */
    #[DataProvider('refusals')]
    public function testTheMatrixAndTheValueRulesRefuseWithAViolationAndStoreNothing(array $change, string $field, string $code): void
    {
        $canary = $this->stored();
        $client = $this->signedIn(Profile::Admin);
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        $refused = $this->send($client, 'PUT', self::URL, $change + OperatorRecord::of($canary->operator));

        self::assertSame(422, $refused->getStatusCode());
        self::assertSame(['field' => $field, 'code' => $code], $refused->toArray(false)['violations'][0] ?? null, $refused->getContent(false));
        self::assertSame(OperatorRecord::of($canary->operator), $client->request('GET', self::URL)->toArray(), 'Nothing stored.');
        $this->assertNoCanary($canary, $refused->getContent(false) . json_encode($handler->getRecords(), \JSON_UNESCAPED_SLASHES));
    }

    /** @return iterable<string, array{array<string, mixed>, string, string}> one case per `require` of every rule in config/operator-rules.yaml, then the value rules */
    public static function refusals(): iterable
    {
        $matrix = Yaml::parseFile(__DIR__ . '/../../../config/operator-rules.yaml');

        foreach ($matrix['rules'] as $index => $rule) {
            $facts = array_map(static fn (array $values): string => $values[0], $rule['when']);

            foreach ($rule['require'] ?? [] as $field) {
                yield 'rule ' . $index . ' requires ' . $field => [$facts + [$field => null], $field, 'required'];
            }
        }

        foreach ($matrix['required'] as $field) {
            yield 'always ' . $field => [[$field => null], $field, 'required'];
        }

        yield 'gmbh without register court' => [['legalForm' => 'gmbh', 'registerCourt' => ' '], 'registerCourt', 'required'];

        yield 'editorial without responsible person' => [['offering' => 'editorial', 'responsiblePerson' => null], 'responsiblePerson', 'required'];

        yield 'unknown country' => [['countryCode' => 'XX'], 'countryCode', 'invalid'];

        yield 'unknown legal form' => [['legalForm' => 'llc'], 'legalForm', 'invalid'];

        yield 'website without https' => [['website' => 'http://canary-website.example.org'], 'website', 'invalid'];

        yield 'letters in developer phone' => [['developerPhone' => '+49 30 ext. 1234'], 'developerPhone', 'invalid'];

        yield 'long developer phone' => [['developerPhone' => '1234567' . str_repeat(' ', 58)], 'developerPhone', 'invalid'];

        yield 'developer URL without https' => [['developerCompany' => 'Agency', 'developerUrl' => 'http://agency.example.org'], 'developerUrl', 'invalid'];

        yield 'bad developer email' => [['developerCompany' => 'Agency', 'developerEmail' => 'not-an-address'], 'developerEmail', 'invalid'];

        yield 'long developer company' => [['developerCompany' => str_repeat('x', 256)], 'developerCompany', 'too_long'];

        yield 'bad developer country' => [['developerCompany' => 'Agency', 'developerCountryCode' => 'ZZ'], 'developerCountryCode', 'invalid'];

        yield 'owner as sameAs' => [['owner' => ['sameAs' => 'owner']], 'owner', 'invalid'];

        yield 'person with unknown member' => [['contactPerson' => ['name' => 'X', 'role' => 'boss']], 'contactPerson', 'invalid'];

        yield 'long representative name' => [['representatives' => [['name' => 'A'], ['name' => str_repeat('n', 256)]]], 'representatives.1.name', 'too_long'];

        yield 'recipient not an address' => [['contactRecipients' => ['canary-recipient-no-at']], 'contactRecipients.0', 'invalid'];

        yield 'number as text' => [['houseNumber' => 12], 'houseNumber', 'invalid'];

        foreach (['publicEmail', 'fromAddress', 'bounceAddress', 'publicReplyAddress', 'dpoEmail', 'developerEmail'] as $field) {
            yield 'CRLF in ' . $field => [[$field => "canary-crlf@internal.invalid\r\nBcc: canary-bcc@internal.invalid"], $field, 'invalid'];
        }

        yield 'CRLF in a recipient' => [['systemRecipients' => ["canary-crlf@internal.invalid\nBcc: canary-bcc@internal.invalid"]], 'systemRecipients.0', 'invalid'];

        yield 'CRLF in a person e-mail' => [['owner' => ['name' => 'A', 'email' => "canary-crlf@internal.invalid\r\nBcc: x@y.z"]], 'owner.email', 'invalid'];

        yield 'CR in single-line text' => [['city' => "Dormagen\rcanary-cr"], 'city', 'invalid'];
    }

    public function testUnknownMembersAndBrokenBodiesStoreNothing(): void
    {
        $canary = $this->stored();
        $client = $this->signedIn(Profile::Admin);

        $unknown = $this->send($client, 'PUT', self::URL, ['id' => 2, 'canary-member' => 'canary-member-value'] + OperatorRecord::of($canary->operator));
        self::assertSame([422, 'invalid_request'], [$unknown->getStatusCode(), $unknown->toArray(false)['code'] ?? null]);
        self::assertStringNotContainsString('canary-member', $unknown->getContent(false));

        foreach (['[]' => 400, '"x"' => 400, '{' => 400, '{"city":"' . str_repeat('x', 32768) . '"}' => 413] as $body => $status) {
            $response = $client->request('PUT', self::URL, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => $body]);
            self::assertSame($status, $response->getStatusCode(), substr($body, 0, 10));
        }
        self::assertSame(OperatorRecord::of($canary->operator), $client->request('GET', self::URL)->toArray());
    }

    public function testTheRulesAreTheMatrixFile(): void
    {
        $client = $this->signedIn(Profile::Admin);

        $rules = $client->request('GET', self::URL . '/rules');

        self::assertSame(200, $rules->getStatusCode());
        $this->assertNoStore($rules);
        self::assertSame(Yaml::parseFile(__DIR__ . '/../../../config/operator-rules.yaml'), $rules->toArray());
    }

    public function testTheSeededEditorialOperatorPublishesItsCompleteConditionalDetails(): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();

        $public = $this->client()->request('GET', '/api/operator')->toArray();

        foreach ($public['details'] as $field => $value) {
            self::assertIsString($value, $field);
            self::assertNotSame('', $value, $field);
        }
        self::assertSame('Alex Demo', $public['responsiblePerson']);
    }

    public function testThePreviewRendersTheDraftWithoutInternalFieldsAndStoresNothing(): void
    {
        $canary = $this->stored();
        $client = $this->signedIn(Profile::Admin);
        $draft = ['city' => 'Draftcity', 'legalName' => 'Draft Name GmbH', 'street' => null] + OperatorRecord::of($canary->operator);

        $preview = $this->send($client, 'POST', '/api/admin/legal/preview', ['locale' => 'en', 'operator' => $draft]);

        self::assertSame(200, $preview->getStatusCode(), $preview->getContent(false));
        $this->assertNoStore($preview);
        $body = $preview->toArray();
        self::assertSame(['operator', 'legalNotice'], array_keys($body));
        self::assertSame(['Draftcity', ''], [$body['operator']['address']['city'], $body['operator']['address']['street']]);
        self::assertSame(['legal-notice', 'en', 'Legal notice of Draft Name GmbH'], [$body['legalNotice']['slug'], $body['legalNotice']['locale'], $body['legalNotice']['title']]);
        self::assertStringContainsString('Draftcity', $body['legalNotice']['bodyHtml']);
        $this->assertNoCanary($canary, $preview->getContent());
        self::assertSame(OperatorRecord::of($canary->operator), $client->request('GET', self::URL)->toArray(), 'Nothing stored.');

        $broken = $this->send($client, 'POST', '/api/admin/legal/preview', ['locale' => 'de', 'operator' => ['fromAddress' => "a@b.c\r\nBcc: canary-bcc@internal.invalid"]]);
        self::assertSame([422, [['field' => 'fromAddress', 'code' => 'invalid']]], [$broken->getStatusCode(), $broken->toArray(false)['violations'] ?? null]);
        self::assertSame(422, $this->send($client, 'POST', '/api/admin/legal/preview', ['locale' => 'de', 'operator' => [], 'extra' => 1])->getStatusCode());
    }

    private function stored(): CanaryOperator
    {
        $canary = CanaryOperator::create();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Basic Demo', 'en', Settings::LOCALES, 'Europe/Berlin'));
        $em->flush();
        $em->clear();

        return $canary;
    }

    private function assertNoCanary(CanaryOperator $canary, string $text): void
    {
        foreach ($canary->hidden as $hidden) {
            foreach (CanaryOperator::variants($hidden) as $variant) {
                self::assertStringNotContainsString($variant, $text, 'A hidden canary leaked: ' . $hidden);
            }
        }
    }

    private function signedIn(Profile $profile, string $email = 'erik@example.org'): Client
    {
        $client = $this->client();
        self::signInAs($client, self::staff($email, profiles: [$profile]));

        return $client;
    }

    private function assertNoStore(ResponseInterface $response): void
    {
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0] ?? '');
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }

    /** @param array<mixed> $body */
    private function send(Client $client, string $method, string $url, array $body): ResponseInterface
    {
        return $client->request($method, $url, [
            'headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'],
            'body'    => json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }
}
