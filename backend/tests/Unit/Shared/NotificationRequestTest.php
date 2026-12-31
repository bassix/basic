<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\OperatorFooterSnapshot;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-95-52: a serializable job with resolved recipient, locale fallback and plaintext fields; R-95-50: no CR/LF addresses. */
#[Group('critical')]
final class NotificationRequestTest extends TestCase
{
    public function testTheRequestSurvivesAJsonRoundTrip(): void
    {
        $request = new NotificationRequest('contact-operator', '019a0000-0000-7000-8000-000000000001', 'operator', 'office@example.com', 'de', $this->branding(), ['name' => 'Ada', 'message' => "Hello\nthere"], 'ada@example.net');

        $json = json_encode($request->toArray(), \JSON_THROW_ON_ERROR);
        $decoded = json_decode($json, true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($decoded);
        $copy = NotificationRequest::fromArray($decoded);

        self::assertEquals($request, $copy);
        self::assertSame('de', $copy->locale);
        self::assertSame('Example Site', $copy->branding->siteName);
        self::assertSame('#112233', $copy->branding->primary);
        self::assertSame('https://example.com/assets/brand/logo.svg', $copy->branding->logoUrl);
        self::assertSame(['name' => 'Ada', 'message' => "Hello\nthere"], $copy->fields);
        self::assertSame('ada@example.net', $copy->replyTo);
        self::assertNull(NotificationRequest::fromArray(['replyTo' => null] + $decoded)->replyTo);
    }

    public function testAnUnsupportedLocaleFallsBackToTheDefaultLocale(): void
    {
        $request = new NotificationRequest('contact-operator', 'rec-1', 'operator', 'office@example.com', 'pl', $this->branding());

        self::assertSame('en', $request->locale, 'Polish is not among the snapshot locales.');
    }

    public function testOldQueuePayloadsWithoutFooterStillDeserialize(): void
    {
        $data = new NotificationRequest('contact-confirmation', 'old-1', 'visitor', 'visitor@example.org', 'en', $this->branding())->toArray();
        unset($data['branding']['operatorFooter']);
        $copy = NotificationRequest::fromArray($data);

        self::assertNull($copy->branding->operatorFooter);
        self::assertSame('Example Site', $copy->branding->siteName);
    }

    public function testTheFooterTravelsWithTheBrandingThroughJson(): void
    {
        $branding = new BrandingSnapshot('Site', 'en', ['en'], operatorFooter: new OperatorFooterSnapshot(['en' => ['Example Ltd']], ['email' => 'public@example.org']));
        $request = new NotificationRequest('invitation', 'new-1', 'staff', 'staff@example.org', 'en', $branding);
        $data = json_decode(json_encode($request->toArray(), \JSON_THROW_ON_ERROR), true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($data);

        self::assertEquals($request, NotificationRequest::fromArray($data));
    }

    /** @return iterable<string, array{0: string}> */
    public static function badAddresses(): iterable
    {
        yield 'line feed' => ["office@example.com\nBcc: victim@example.net"];

        yield 'carriage return' => ["office@example.com\r"];

        yield 'no at sign' => ['office.example.com'];

        yield 'two addresses' => ['a@example.com, b@example.com'];

        yield 'empty' => [''];
    }

    #[DataProvider('badAddresses')]
    public function testAnAddressWithCrLfOrInvalidSyntaxIsRefused(string $address): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new NotificationRequest('contact-operator', 'rec-1', 'operator', $address, 'en', $this->branding());
    }

    #[DataProvider('badAddresses')]
    public function testAReplyAddressWithCrLfOrInvalidSyntaxIsRefused(string $address): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new NotificationRequest('contact-operator', 'rec-1', 'operator', 'office@example.com', 'en', $this->branding(), [], $address);
    }

    /** @return iterable<string, array{0: array<array-key, mixed>}> */
    public static function badFields(): iterable
    {
        yield 'nested array' => [['message' => ['nested' => 'value']]];

        yield 'object' => [['message' => new \stdClass()]];

        yield 'integer value' => [['count' => 3]];

        yield 'numeric key' => [['hello']];
    }

    /** @param array<array-key, mixed> $fields */
    #[DataProvider('badFields')]
    public function testFieldsMustBePlaintextStringsAlreadyAtConstruction(array $fields): void
    {
        try {
            new NotificationRequest('contact-operator', 'rec-1', 'operator', 'office@example.com', 'en', $this->branding(), $fields);
            self::fail('The field must be refused at construction.');
        } catch (\InvalidArgumentException $exception) {
            self::assertStringContainsString('plaintext strings', $exception->getMessage());
        }
    }

    public function testFieldsFromJsonMustBePlaintextStringsAndIdentifiersStayShort(): void
    {
        $data = new NotificationRequest('contact-operator', 'rec-1', 'operator', 'office@example.com', 'en', $this->branding())->toArray();

        try {
            NotificationRequest::fromArray(['fields' => ['message' => ['nested' => 'object']]] + $data);
            self::fail('A nested field must be refused.');
        } catch (\InvalidArgumentException $exception) {
            self::assertStringContainsString('plaintext strings', $exception->getMessage());
        }

        $this->expectException(\InvalidArgumentException::class);
        new NotificationRequest('contact operator', 'rec-1', 'operator', 'office@example.com', 'en', $this->branding());
    }

    private function branding(): BrandingSnapshot
    {
        return new BrandingSnapshot('Example Site', 'en', ['en', 'de'], '#112233', null, null, 'https://example.com/assets/brand/logo.svg');
    }
}
