<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Application\ContactExtraField;
use App\Core\Contact\Application\ContactExtraFieldType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** Typed extra contact fields (R-31-12): a choice accepts only its allowlist, formats and lengths hold, nothing is ever echoed. */
#[Group('critical')]
final class ContactExtraFieldTest extends TestCase
{
    /** @return iterable<string, array{ContactExtraField, mixed, ?string}> */
    public static function values(): iterable
    {
        $choice = static fn (ContactExtraFieldType $type): ContactExtraField => new ContactExtraField('product', $type, options: ['facades' => [], 'roofs' => []]);

        yield 'select in list' => [$choice(ContactExtraFieldType::Select), 'facades', null];

        yield 'select outside list' => [$choice(ContactExtraFieldType::Select), 'walls', 'invalid'];

        yield 'radio with padding' => [$choice(ContactExtraFieldType::Radio), ' facades', 'invalid'];

        yield 'radio with CRLF canary' => [$choice(ContactExtraFieldType::Radio), "facades\r\nBcc: x@example.invalid", 'invalid'];

        yield 'choice as array' => [$choice(ContactExtraFieldType::Select), ['facades'], 'invalid'];

        yield 'optional empty' => [new ContactExtraField('a'), '  ', null];

        yield 'required empty' => [new ContactExtraField('a', required: true), '', 'required'];

        yield 'required missing' => [new ContactExtraField('a', required: true), null, 'required'];

        yield 'text with CRLF canary' => [new ContactExtraField('a'), "Acme\r\nBcc: x@example.invalid", 'invalid'];

        yield 'text with U+2028' => [new ContactExtraField('a'), "Acme\u{2028}Bcc: x", 'invalid'];

        yield 'text with U+2029' => [new ContactExtraField('a'), "Acme\u{2029}Bcc: x", 'invalid'];

        yield 'text with U+0085' => [new ContactExtraField('a'), "Acme\u{0085}x", 'invalid'];

        yield 'text too long' => [new ContactExtraField('a'), str_repeat('a', 101), 'too_long'];

        yield 'text malformed UTF-8' => [new ContactExtraField('a'), "\xC3\x28", 'invalid'];

        yield 'textarea keeps newlines' => [new ContactExtraField('a', ContactExtraFieldType::Textarea), "one\r\ntwo\tthree", null];

        yield 'textarea control char' => [new ContactExtraField('a', ContactExtraFieldType::Textarea), "one\x00two", 'invalid'];

        yield 'textarea too long' => [new ContactExtraField('a', ContactExtraFieldType::Textarea), str_repeat('a', 2001), 'too_long'];

        yield 'tel plain' => [new ContactExtraField('a', ContactExtraFieldType::Tel), '+49 (0) 221 4710-567', null];

        yield 'tel letters' => [new ContactExtraField('a', ContactExtraFieldType::Tel), '<script>1234', 'invalid'];

        yield 'email plain' => [new ContactExtraField('a', ContactExtraFieldType::Email), 'a@example.org', null];

        yield 'email with two addresses' => [new ContactExtraField('a', ContactExtraFieldType::Email), 'a@example.org, b@example.org', 'invalid'];
    }

    #[DataProvider('values')]
    public function testAValueIsAcceptedOrRefusedByItsType(ContactExtraField $field, mixed $value, ?string $code): void
    {
        self::assertSame($code, $field->violation($value));
    }

    public function testLabelsFallBackToEnglishAndThenTheNameAndAChoiceNeedsOptions(): void
    {
        $field = new ContactExtraField('product', ContactExtraFieldType::Select, options: ['facades' => ['de' => 'Fassaden']], labels: ['en' => 'Product']);

        self::assertSame(['Product', 'Product', 'facades', 'Fassaden'], [$field->label('de'), $field->label('fr'), $field->optionLabel('facades', 'en'), $field->optionLabel('facades', 'de')]);
        self::assertSame('a', new ContactExtraField('a')->label('de'));
        $this->expectException(\InvalidArgumentException::class);
        new ContactExtraField('product', ContactExtraFieldType::Radio);
    }
}
