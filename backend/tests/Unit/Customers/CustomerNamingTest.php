<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

use App\Core\Customers\Domain\Person\CustomerName;
use App\Core\Customers\Domain\Person\VatId;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

/** The one name of a customer and the form of a VAT id (plan 31, R-31-120, R-31-134). */
#[Group('critical')]
final class CustomerNamingTest extends TestCase
{
    #[TestWith(['Example Ltd', 'Ada', 'Lovelace', 'ada@example.org', 'Example Ltd'])]
    #[TestWith([null, 'Ada', 'Lovelace', 'ada@example.org', 'Ada Lovelace'])]
    #[TestWith([null, null, 'Lovelace', 'ada@example.org', 'Lovelace'])]
    #[TestWith([null, ' ', null, 'ada@example.org', 'ada@example.org'])]
    #[TestWith(['Example Ltd', null, null, null, 'Example Ltd'])]
    #[TestWith([null, null, null, null, ''])]
    public function testTheCompanyComesFirstThenThePersonThenTheAddress(?string $company, ?string $first, ?string $last, ?string $email, string $name): void
    {
        self::assertSame($name, CustomerName::of($company, $first, $last, $email));
    }

    /**
     * Every prefix of the table of R-31-134, each with one right value and wrong ones beside it.
     *
     * @param list<string> $wrong
     */
    #[TestWith(['ATU12345678', ['AT12345678', 'ATU1234567']])]
    #[TestWith(['BE0123456789', ['BE2123456789', 'BE012345678']])]
    #[TestWith(['BG123456789', ['BG12345678', 'BG12345678901']])]
    #[TestWith(['CY12345678X', ['CY123456789', 'CY1234567X']])]
    #[TestWith(['CZ1234567890', ['CZ1234567', 'CZ12345678901']])]
    #[TestWith(['DE123456789', ['DE12345678', 'DE1234567890', 'DE12345678A']])]
    #[TestWith(['DK12345678', ['DK1234567', 'DK123456789']])]
    #[TestWith(['EE123456789', ['EE12345678']])]
    #[TestWith(['EL123456789', ['EL12345678']])]
    #[TestWith(['ESX1234567X', ['ES12345678', 'ESX12345678X']])]
    #[TestWith(['FI12345678', ['FI123456789']])]
    #[TestWith(['FRXX123456789', ['FR123456789', 'FRXXX12345678']])]
    #[TestWith(['HR12345678901', ['HR1234567890']])]
    #[TestWith(['HU12345678', ['HU1234567']])]
    #[TestWith(['IE1234567WA', ['IE1234567', 'IE12345678']])]
    #[TestWith(['IT12345678901', ['IT1234567890']])]
    #[TestWith(['LT123456789012', ['LT1234567890']])]
    #[TestWith(['LU12345678', ['LU123456789']])]
    #[TestWith(['LV12345678901', ['LV123456789']])]
    #[TestWith(['MT12345678', ['MT1234567']])]
    #[TestWith(['NL123456789B01', ['NL123456789', 'NL123456789C01']])]
    #[TestWith(['PL1234567890', ['PL123456789']])]
    #[TestWith(['PT123456789', ['PT1234567890']])]
    #[TestWith(['RO12', ['RO1', 'RO12345678901']])]
    #[TestWith(['SE123456789012', ['SE1234567890']])]
    #[TestWith(['SI12345678', ['SI1234567']])]
    #[TestWith(['SK1234567890', ['SK123456789']])]
    #[TestWith(['XI123456789', ['XI12345678']])]
    #[TestWith(['GB123456789012', ['GB1234567890']])]
    #[TestWith(['CHE123456789MWST', ['CH123456789', 'CHE123456789MW']])]
    #[TestWith(['NO123456789MVA', ['NO12345678', 'NO123456789MV']])]
    #[TestWith(['ZZ12AB', ['Z', 'ZZ1', '12345678', 'ZZ1234567890123456789', 'ZZ12/3', "ZZ123\n4", 'ŻZ1234']])]
    public function testAVatIdIsStoredInOneFormAndHasTheFormatOfItsPrefix(string $right, array $wrong): void
    {
        self::assertSame($right, VatId::normalized($right));
        self::assertSame($right, VatId::normalized(' ' . strtolower(substr($right, 0, 4)) . '. -' . substr($right, 4) . ' '));

        foreach ($wrong as $value) {
            self::assertNull(VatId::normalized($value), $value);
        }
    }
}
