<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

use App\Core\Customers\Application\Person\PersonTraces;
use App\Core\Customers\Domain\Person\Person;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/**
 * Whether a text speaks of a person (R-31-128, R-31-130). The answer is a hint for staff, no file and no removal follows from it
 * (#3060). A new case belongs into this table.
 */
#[Group('critical')]
final class PersonTracesTest extends TestCase
{
    /** At Acme: Bruno Berg, b.b@acme.example. Beside the text what is kept of him and what is different from that, and whether it speaks of him. */
    private const array CASES = [
        // names
        'the first name'                            => ['c/o Bruno', [], true],
        'the last name'                             => ['Mr Berg', [], true],
        'in capitals and with an accent'            => ['BRÚNO', [], true],
        'with the s of a genitive'                  => ["Bruno's desk", [], true],
        'with an s and no apostrophe'               => ['Brunos Büro', [], true],
        'between other signs'                       => ['(Berg/Winter)', [], true],
        'inside another word'                       => ['Bergstraße 3', [], false],
        'at the end of another word'                => ['Nürnberg', [], false],
        'nobody'                                    => ['Reception', [], false],
        'an empty text'                             => ['', [], false],
        'an umlaut written out'                     => ['Frau Mueller', ['last' => 'Müller'], true],
        'an umlaut where the name has none'         => ['Frau Müller', ['last' => 'Mueller'], true],
        'an umlaut without its dots'                => ['Frau Muller', ['last' => 'Müller'], true],
        'a sharp s'                                 => ['Herr Weiss', ['last' => 'Weiß'], true],
        'a Polish letter'                           => ['pan Lukasz', ['first' => 'Łukasz'], true],
        'a double name with a space for the hyphen' => ['Anna Lena', ['first' => 'Anna-Lena'], true],
        'a double name over two spaces'             => ['Anna  Lena', ['first' => 'Anna Lena'], true],
        'half a double name'                        => ['Anna', ['first' => 'Anna-Lena'], false],
        'a name with a sign of a pattern'           => ['for Ann(e)', ['first' => 'Ann(e)'], true],
        // short names
        'the only name is a letter'            => ['Staircase A', ['first' => null, 'last' => 'A'], true],
        'the letter in the other case'         => ['a side street', ['first' => null, 'last' => 'A'], false],
        'the letter inside a word'             => ['Aachen', ['first' => null, 'last' => 'A'], false],
        'a letter beside a longer name'        => ['Staircase A', ['first' => 'A'], false],
        'a letter and the longer name'         => ['A. Berg', ['first' => 'A'], true],
        'two letters'                          => ['for A B', ['first' => 'A', 'last' => 'B'], true],
        'one of two letters'                   => ['Staircase A', ['first' => 'A', 'last' => 'B'], false],
        'a name of one sign in another script' => ['李 mobile', ['first' => null, 'last' => '李'], true],
        'no name at all'                       => ['Bruno Berg', ['first' => null, 'last' => null], false],
        // the name of the company
        'the company alone'                             => ['Berg Ltd', ['company' => 'Berg Ltd'], false],
        'the company in a line'                         => ['c/o Berg Ltd, gate 2', ['company' => 'Berg Ltd'], false],
        'he beside the company'                         => ['Bruno, Berg Ltd', ['company' => 'Berg Ltd'], true],
        'his last name beside the company'              => ['Berg at Berg Ltd', ['company' => 'Berg Ltd'], true],
        'his last name without the rest of the company' => ['Mr Berg', ['company' => 'Berg Ltd'], true],
        'a name that begins with the company'           => ['Mr Acmeson', ['last' => 'Acmeson'], true],
        'a name that contains the company'              => ['Mr van Acme-Berg', ['last' => 'van Acme-Berg'], true],
        'an address at the domain of the company'       => ['mail b.b@acme.example', [], true],
        'another address at the domain of the company'  => ['c.w@acme.example', [], false],
        'a number with the company beside it'           => ['Acme 0170 5550102', ['kept' => ['+49 170 5550102']], true],
        'a company that is a number'                    => ['0170 5550102', ['kept' => ['+49 170 5550102'], 'company' => '0170'], true],
        // e-mail addresses
        'his address in capitals'              => ['B.B@ACME.EXAMPLE', [], true],
        'his address at the end of a sentence' => ['Write to b.b@acme.example.', [], true],
        'his other address'                    => ['private@example.net', ['kept' => ['private@example.net']], true],
        'an address that ends like his'        => ['x.b.b@acme.example', [], false],
        'an address that goes on after his'    => ['b.b@acme.example.org', [], false],
        // numbers
        'as it is kept'                               => ['+49 170 5550102', ['kept' => ['+49 170 5550102']], true],
        'dialled at home'                             => ['0170/5550102', ['kept' => ['+49 170 5550102']], true],
        'with two zeros and one in brackets'          => ['0049 (0)170-555 01 02', ['kept' => ['+49 170 5550102']], true],
        'kept as dialled at home'                     => ['+491705550102', ['kept' => ['0170 5550102']], true],
        'kept with two zeros'                         => ['+49 (0) 170 5550102', ['kept' => ['0049170 5550102']], true],
        'a country that keeps the zero'               => ['+39 02 12345678', ['kept' => ['02 12345678']], true],
        'with a dash and a space of a word processor' => ["0170\u{2013}555\u{A0}0102", ['kept' => ['0170 5550102']], true],
        'behind a house number'                       => ['Harbour Street 3 0170 5550102', ['kept' => ['0170 5550102']], true],
        'behind a postal code'                        => ['41542 0170 5550102', ['kept' => ['0170 5550102']], true],
        'before another number'                       => ['0170 5550102 / 02133 5550199', ['kept' => ['0170 5550102']], true],
        'behind another number'                       => ['02133 5550199, 0170 5550102', ['kept' => ['0170 5550102']], true],
        'with an extension'                           => ['02133 55501-12', ['kept' => ['02133 55501']], true],
        'one digit more'                              => ['0170 55501021', ['kept' => ['0170 5550102']], false],
        'one digit less'                              => ['0170 555010', ['kept' => ['0170 5550102']], false],
        'without the area it is kept without'         => ['5550102', ['kept' => ['5550102']], true],
        'without separators'                          => ['Mobile 491705550102', ['kept' => ['0170 5550102']], true],
        'with the signs of another country'           => ["0170'555,01,02", ['kept' => ['+49 170 5550102']], true],
        'kept without the country'                    => ['+49 170 5550102', ['kept' => ['0170 5550102']], true],
        // numbers of another country
        'abroad'                               => ['+43 1 5550102', ['kept' => ['0043 (0)1 5550102']], true],
        'abroad, as dialled there'             => ['01/5550102', ['kept' => ['+43 1 5550102']], true],
        'a country code of three digits'       => ['00352 621 555 010', ['kept' => ['+352 621555010']], true],
        'a country code that ends with a zero' => ['00420 762 119947', ['kept' => ['+420 762119947']], true],
        // more than it should, because staff look at it
        'the same end in another area'        => ['040 12345678', ['kept' => ['+49 30 12345678']], true],
        'the same end behind another country' => ['+49 1 5550102', ['kept' => ['+43 1 5550102']], true],
        'an order number that ends like it'   => ['Order 9001705550102', ['kept' => ['0170 5550102']], true],
        // short numbers, and digits that belong to something else
        'a short one'                        => ['Ext. 4321', ['kept' => ['4321']], true],
        'a short one with a zero'            => ['Ext. 4321', ['kept' => ['04321']], false],
        'a short one in a longer number'     => ['Ext. 43210', ['kept' => ['4321']], false],
        'a short one that is a house number' => ['Harbour Street 42', ['kept' => ['42']], true],
        'a postal code that begins like it'  => ['43210 Dormagen', ['kept' => ['4321']], false],
        'an order number that goes on'       => ['Order 017055501020', ['kept' => ['0170 5550102']], false],
    ];

    /** @return iterable<string, array{string, array{first?: ?string, last?: ?string, kept?: list<string>, company?: string}, bool}> */
    public static function cases(): iterable
    {
        yield from self::CASES;
    }

    /** @param array{first?: ?string, last?: ?string, kept?: list<string>, company?: string} $with */
    #[DataProvider('cases')]
    public function testATextSpeaksOfHimOrNot(string $text, array $with, bool $speaks): void
    {
        $bruno = Person::enteredByStaff('019a0000-0000-7000-8000-000000000060', '019a0000-0000-7000-8000-000000000061', 'b.b@acme.example', \array_key_exists('first', $with) ? $with['first'] : 'Bruno', \array_key_exists('last', $with) ? $with['last'] : 'Berg', 'en', new \DateTimeImmutable('2031-03-01 10:00:00'));
        $traces = PersonTraces::of($bruno, $with['kept'] ?? []);

        self::assertSame($speaks, $traces->in($text, $with['company'] ?? 'Acme'));
    }
}
