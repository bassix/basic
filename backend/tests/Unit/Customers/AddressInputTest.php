<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

use App\Core\Customers\Application\Person\AddressInput;
use App\Core\Customers\Application\PostalInput;
use App\Core\Customers\Domain\Person\PostalAddress;
use App\Core\Shared\Application\Rejected;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The postal value of the person model (design check of #2507): required fields, characters and the codes by country. */
#[Group('critical')]
final class AddressInputTest extends TestCase
{
    private const array VALID = ['lastName' => 'Lovelace', 'street' => 'Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'];

    public function testAValueIsTrimmedAndAbsentOrNullFieldsAreEmpty(): void
    {
        $postal = $this->input()->postal(['lastName' => ' Lovelace ', 'company' => null] + self::VALID);

        self::assertSame(['', 'Lovelace', '', 'Street 1', '', '41542', 'Dormagen', '', 'DE', ''], array_values($postal->values()));
    }

    /** One of the two names is enough, for private customers and companies (R-31-137). */
    public function testAnAddressNamesAPersonOrACompany(): void
    {
        $company = $this->input()->postal(['lastName' => '', 'company' => ' Example Ltd '] + self::VALID);
        self::assertSame(['', 'Example Ltd'], [$company->lastName, $company->company]);

        foreach ([['lastName' => null], ['lastName' => '', 'company' => "\u{00A0} "], ['lastName' => '', 'firstName' => 'Ada']] as $without) {
            try {
                $this->input()->postal($without + self::VALID);
                self::fail('An address without a name was accepted.');
            } catch (Rejected $refusal) {
                self::assertSame([['field' => 'lastName', 'code' => 'required']], $refusal->violations);
            }
        }
    }

    /** @return iterable<string, array{string, string, bool}> */
    public static function codes(): iterable
    {
        yield 'German' => ['DE', '01067', true];

        yield 'German, too short' => ['DE', '4154', false];

        yield 'Austrian' => ['AT', '1010', true];

        yield 'Austrian, too long' => ['AT', '10100', false];

        yield 'Dutch, without the space' => ['NL', '1011ab', true];

        yield 'Dutch, letters missing' => ['NL', '1011', false];

        yield 'Polish' => ['PL', '00-950', true];

        yield 'Polish, without the dash' => ['PL', '00950', false];

        yield 'British' => ['GB', 'SW1A 1AA', true];

        yield 'British, digits only' => ['GB', '12345', false];

        yield 'American with four more' => ['US', '12345-6789', true];

        yield 'Czech' => ['CZ', '110 00', true];

        yield 'a country without a fixed format' => ['JP', '100-0001', true];

        yield 'a sign no code has' => ['JP', '100/0001', false];
    }

    #[DataProvider('codes')]
    public function testThePostalCodeFollowsItsCountry(string $country, string $code, bool $accepted): void
    {
        try {
            $postal = $this->input()->postal(['country' => $country, 'postalCode' => $code] + self::VALID);
            self::assertTrue($accepted);
            self::assertSame($code, $postal->postalCode, 'Stored as entered.');
        } catch (Rejected $refusal) {
            self::assertFalse($accepted);
            self::assertSame([['field' => 'postalCode', 'code' => 'invalid']], $refusal->violations);
        }
    }

    /** @return iterable<string, array{string}> */
    public static function countriesWithoutAFormat(): iterable
    {
        // No format is known for these, with or without a postal code system.
        foreach (['AE', 'HK', 'JP', 'BR'] as $country) {
            yield $country => [$country];
        }
    }

    #[DataProvider('countriesWithoutAFormat')]
    public function testACountryWithoutAKnownFormatNeedsNoPostalCode(string $country): void
    {
        self::assertSame('', $this->input()->postal(['country' => $country, 'postalCode' => ''] + self::VALID)->postalCode);
    }

    public function testTheFormatIsCheckedOnlyWhenCodeOrCountryChanges(): void
    {
        $stored = PostalAddress::of(['postalCode' => 'old 1', 'city' => 'Dormagen'] + self::VALID);

        self::assertSame('Neuss', $this->input()->postal(['city' => 'Neuss'] + $stored->values(), $stored)->city);

        foreach ([['postalCode' => 'old 2'], ['country' => 'AT']] as $change) {
            try {
                $this->input()->postal($change + $stored->values(), $stored);
                self::fail('A changed code or country was not checked.');
            } catch (Rejected $refusal) {
                self::assertSame([['field' => 'postalCode', 'code' => 'invalid']], $refusal->violations);
            }
        }
    }

    /** @return iterable<string, array{array<string, mixed>, string, string}> */
    public static function refusals(): iterable
    {
        foreach (['lastName', 'street', 'postalCode', 'city', 'country'] as $field) {
            yield $field . ' is required' => [[$field => '  '], $field, 'required'];
        }

        yield 'a line break' => [['street' => "Street\n1"], 'street', 'control'];

        yield 'a direction override' => [['lastName' => "Love\u{202E}lace"], 'lastName', 'control'];

        yield 'too long' => [['company' => str_repeat('x', 101)], 'company', 'too_long'];

        yield 'a lower-case country' => [['country' => 'de'], 'country', 'invalid'];

        yield 'no country' => [['country' => 'XX'], 'country', 'invalid'];

        yield 'words as phone' => [['phone' => 'call me'], 'phone', 'invalid'];

        yield 'a number as city' => [['city' => 5], 'city', 'invalid'];
    }

    /** @param array<string, mixed> $change */
    #[DataProvider('refusals')]
    public function testARefusedValueNamesItsField(array $change, string $field, string $code): void
    {
        try {
            $this->input()->postal($change + self::VALID);
            self::fail('Accepted.');
        } catch (Rejected $refusal) {
            self::assertContains(['field' => $field, 'code' => $code], $refusal->violations);
        }
    }

    public function testAMemberThatIsNoPostalFieldIsRefused(): void
    {
        $this->expectException(Rejected::class);
        $this->input()->postal(self::VALID + ['source' => 'customer']);
    }

    private function input(): AddressInput
    {
        return new AddressInput(new PostalInput(\dirname(__DIR__, 4) . '/frontend/libs/core/contexts/customers/countries.json'));
    }
}
