<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Application\ContactKind;
use App\Core\Site\Application\PublicContacts;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Infrastructure\Persistence\DoctrineSiteRepository;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\MaskedParts;
use App\Tests\Support\OperatorEdit;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class OperatorTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testSeededOperatorReturnsExactlyTheAllowlistedFieldsAndEncodedContacts(): void
    {
        $client = self::createClient();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $response = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(200);
        $directives = array_map(trim(...), explode(',', $response->getHeaders()['cache-control'][0]));
        sort($directives);
        self::assertSame(['max-age=60', 'public'], $directives);
        self::assertResponseHasHeader('etag');
        self::assertSame([
            'legalName'         => 'Demo Studio GmbH',
            'tradeName'         => 'Demo Studio',
            'legalForm'         => 'gmbh',
            'owner'             => 'Alex Demo',
            'representatives'   => ['Alex Demo', 'Sam Example'],
            'contactPerson'     => 'Alex Demo',
            'responsiblePerson' => 'Alex Demo',
            'address'           => ['street' => 'Meßweg', 'houseNumber' => '7', 'addressSuffix' => 'Demo office', 'postalCode' => '41542', 'city' => 'Dormagen', 'region' => 'Nordrhein-Westfalen', 'countryCode' => 'DE'],
            // The wire contract: chunks of four characters, each reversed and Base64-encoded; unset kinds are omitted.
            'contacts' => [
                'email'    => ['kind' => 'email', 'parts' => ['bGxlaA==', 'ZWRAbw==', 'cy1vbQ==', 'aWR1dA==', 'bmkubw==', 'aWxhdg==', 'ZA==']],
                'phone'    => ['kind' => 'phone', 'parts' => ['IDk0Kw==', 'IDEyMg==', 'MDE3NA==', 'MjQx']],
                'mobile'   => ['kind' => 'mobile', 'parts' => ['IDk0Kw==', 'IDE1MQ==', 'MDU1NQ==', 'NDQx']],
                'whatsapp' => ['kind' => 'whatsapp', 'parts' => ['IDk0Kw==', 'IDE1MQ==', 'MDU1NQ==', 'MzQx']],
            ],
            'website' => 'https://example.org',
            'details' => [
                'registerCourt'        => 'Amtsgericht Neuss', 'registerNumber' => 'DEMO-HRB', 'vatId' => 'DEMO-VAT', 'economicId' => 'DEMO-ECONOMIC-ID',
                'supervisoryAuthority' => 'Fictional demo supervisory authority',
                'professionalInfo'     => 'Fictional demo profession; no real qualification or chamber membership.',
                'dpoName'              => 'Demo Privacy Officer (fictional)', 'responsibleAddress' => 'Meßweg 7, 41542 Dormagen, DE (fictional company, real office address)',
                'hostingProvider'      => 'Demo Hosting', 'hostingCountry' => 'DE',
            ],
            'developer' => null,
        ], $response->toArray());
    }

    public function testDecodingThePartsYieldsTheSeededContactValues(): void
    {
        $client = self::createClient();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $contacts = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']])->toArray()['contacts'];
        $service = new PublicContacts(new DoctrineSiteRepository(self::getContainer()->get(EntityManagerInterface::class), self::getContainer()->get(\App\Core\Shared\Application\ModuleSettings::class)));

        self::assertSame(['email', 'phone', 'mobile', 'whatsapp'], array_keys($contacts));

        foreach (ContactKind::cases() as $kind) {
            $value = $service->value($kind);

            if (null === $value) {
                self::assertArrayNotHasKey($kind->value, $contacts, 'A kind without a value is omitted.');

                continue;
            }

            self::assertSame($kind->value, $contacts[$kind->value]['kind']);
            self::assertSame($value, MaskedParts::decode($contacts[$kind->value]['parts']), 'The parts of ' . $kind->value . ' decode to the stored value.');
        }
        self::assertSame('hello@demo-studio.invalid', MaskedParts::decode($contacts['email']['parts']));
        self::assertSame('+49 221 4710142', MaskedParts::decode($contacts['phone']['parts']));
        self::assertSame('+49 151 5550143', MaskedParts::decode($contacts['whatsapp']['parts']));
        self::assertSame('+49 151 5550144', MaskedParts::decode($contacts['mobile']['parts']));
    }

    public function testAnOperatorWithoutAnyPublicContactAnswersAJsonObject(): void
    {
        $client = self::createClient();
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'publicEmail', '');
        OperatorEdit::plant($operator, 'publicPhone', '');
        OperatorEdit::plant($operator, 'mobile', null);
        OperatorEdit::plant($operator, 'whatsapp', null);
        OperatorEdit::plant($operator, 'fax', null);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($operator);
        $em->flush();
        $body = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']])->getContent();

        self::assertResponseStatusCodeSame(200);
        self::assertStringContainsString('"contacts":{}', $body);
        self::assertInstanceOf(\stdClass::class, json_decode($body, false, 512, \JSON_THROW_ON_ERROR)->contacts);
    }

    public function testNoStringMatchesAnEmailPatternOrAPhoneNumberOfTheSeededOperator(): void
    {
        $client = self::createClient();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $body = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']])->getContent();
        $phone = new PublicContacts(new DoctrineSiteRepository(self::getContainer()->get(EntityManagerInterface::class), self::getContainer()->get(\App\Core\Shared\Application\ModuleSettings::class)))->value(ContactKind::Phone);
        self::assertNotNull($phone);

        self::assertDoesNotMatchRegularExpression('/@|[0-9]{6,}/', $body);
        self::assertDoesNotMatchRegularExpression('/[\w.+-]+@[\w-]+\.\w+/', $body);
        self::assertStringNotContainsString(preg_replace('/\D/', '', $phone) ?? '', preg_replace('/\D/', '', $body) ?? '');
        $contacts = new PublicContacts(new DoctrineSiteRepository(self::getContainer()->get(EntityManagerInterface::class), self::getContainer()->get(\App\Core\Shared\Application\ModuleSettings::class)));

        foreach ([ContactKind::Phone, ContactKind::Mobile, ContactKind::Whatsapp] as $kind) {
            $value = $contacts->value($kind);
            self::assertNotNull($value);
            self::assertMatchesRegularExpression('/\d(?:[\s().\/-]*\d){5,}/', $value, 'The guard must detect every seeded public phone.');
            self::assertStringNotContainsString($value, $body);
            self::assertStringNotContainsString(preg_replace('/\D/', '', $value) ?? '', preg_replace('/\D/', '', $body) ?? '');
        }

        // Check phone-like sequences per JSON string; a house number and postcode separated by a comma are an address.
        $strings = [];
        $decoded = json_decode($body, true, 512, \JSON_THROW_ON_ERROR);
        array_walk_recursive($decoded, static function (mixed $value) use (&$strings): void {
            if (is_string($value)) {
                $strings[] = $value;
            }
        });
        self::assertNotEmpty($strings);

        foreach ($strings as $string) {
            self::assertDoesNotMatchRegularExpression('/\d(?:[\s().\/-]*\d){5,}/', $string, $string);
        }
    }

    public function testConditionalRequestWithTheETagAnswersNotModified(): void
    {
        $client = self::createClient();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $etag = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']])->getHeaders()['etag'][0];

        self::assertSame(304, $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json', 'If-None-Match' => $etag]])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json', 'If-None-Match' => '"other"']])->getStatusCode());
    }

    public function testUnsupportedAcceptLanguageDoesNotChangeTheResponse(): void
    {
        $client = self::createClient();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $plain = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']])->getContent();
        $response = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json', 'Accept-Language' => 'xx-YY, sv;q=0.8']]);

        self::assertResponseStatusCodeSame(200);
        self::assertSame($plain, $response->getContent());
    }

    public function testMissingOperatorAnswersAGenericUncachedProblem404(): void
    {
        $response = self::createClient()->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(404);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        self::assertSame(['type' => 'about:blank', 'title' => 'Not Found', 'status' => 404, 'detail' => 'The requested resource was not found.'], $response->toArray(false));
    }

    public function testQueryParametersCannotSelectOtherViewsOrFields(): void
    {
        $client = self::createClient();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $plain = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']])->getContent();
        $query = $client->request('GET', '/api/operator?kind=email&fields=fromAddress,contactRecipients&groups[]=admin&properties[]=dpoEmail', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(200);
        self::assertSame($plain, $query->getContent());
    }

    public function testSeedingPreservesClearedFieldsOfAnEditedDemo(): void
    {
        self::createClient();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $seeder = self::getContainer()->get(OperatorSeeder::class);
        $seeder->seed();
        $operator = $em->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $operator);
        OperatorEdit::apply($operator, website: null);
        OperatorEdit::apply($operator, whatsapp: null);
        OperatorEdit::apply($operator, legalName: 'Edited Studio GmbH');
        $em->flush();

        $seeder->seed();
        self::assertSame([null, null, 'Edited Studio GmbH'], [$operator->website, $operator->whatsapp, $operator->legalName]);

        OperatorEdit::apply($operator, website: 'https://edited.example.org');
        OperatorEdit::apply($operator, whatsapp: '+49 151 5550177');
        $em->flush();
        $seeder->seed();
        $em->clear();
        $stored = $em->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $stored);
        self::assertSame(['https://edited.example.org', '+49 151 5550177'], [$stored->website, $stored->whatsapp]);
    }

    public function testSeedingKeepsTheEmptyFieldsOfAConfiguredOperator(): void
    {
        self::createClient();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::apply($operator, website: null);
        OperatorEdit::apply($operator, whatsapp: null);
        $em->persist($operator);
        $em->flush();

        self::getContainer()->get(OperatorSeeder::class)->seed();
        $em->clear();
        $stored = $em->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $stored);
        self::assertSame([null, null], [$stored->website, $stored->whatsapp]);
    }

    public function testWritesAreNotAllowed(): void
    {
        self::createClient()->request('POST', '/api/operator', ['json' => ['legalName' => 'Unwanted']]);
        self::assertResponseStatusCodeSame(405);
        self::assertSame(0, self::getContainer()->get(EntityManagerInterface::class)->getRepository(Operator::class)->count([]));
    }
}
