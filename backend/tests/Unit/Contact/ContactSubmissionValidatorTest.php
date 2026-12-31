<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Application\ContactFormExtensionInterface;
use App\Core\Contact\Application\ContactSubmissionValidator;
use App\Core\Shared\Application\AntiSpam\Submission;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-31-02 field rules: each violation names the field and a code, never the value; extensions append theirs. */
#[Group('critical')]
final class ContactSubmissionValidatorTest extends TestCase
{
    private const array VALID = ['name' => 'Jo', 'email' => 'jo@example.org', 'subject' => 'Hi', 'message' => 'Ten chars!', 'consent' => true, 'locale' => 'en'];

    public function testTheBoundariesOfEveryRuleHold(): void
    {
        $validator = new ContactSubmissionValidator([], requireAcknowledgement: true);

        self::assertSame([], $validator->violations($this->submission([])));
        self::assertSame([], $validator->violations($this->submission(['name' => str_repeat('n', 100), 'subject' => str_repeat('s', 150), 'message' => "Line one\nline two\ttabbed, " . str_repeat('m', 4970)])));
        self::assertSame([], $validator->violations($this->submission(['subject' => null])), 'The subject is optional.');
        self::assertSame([], $validator->violations($this->submission(['message' => 'Zehn Zeichen 😀 \u{200D} fine'])), 'Format characters of emoji sequences are not control characters.');

        $codes = static fn (array $violations): array => array_column($violations, 'code', 'field');
        self::assertSame(['name' => 'too_short', 'email' => 'invalid', 'subject' => 'too_long', 'message' => 'too_short', 'consent' => 'required'], $codes($validator->violations($this->submission(['name' => 'J', 'email' => "a@b.example\r\nBcc: c@d.example", 'subject' => str_repeat('s', 151), 'message' => 'Nine chr!', 'consent' => 'true']))));
        self::assertSame(['name' => 'too_long', 'email' => 'invalid', 'message' => 'too_long'], $codes($validator->violations($this->submission(['name' => str_repeat('n', 101), 'email' => 'not an address', 'message' => str_repeat('m', 5001)]))));
        self::assertSame(['name' => 'required', 'email' => 'required', 'message' => 'required', 'consent' => 'required'], $codes($validator->violations(new Submission('contact', '', '', '', null, []))));
        self::assertSame(['name' => 'invalid', 'subject' => 'invalid', 'message' => 'invalid'], $codes($validator->violations($this->submission(['name' => "Jo\u{0}", 'subject' => "Hi\r\n", 'message' => "Ten chars!\u{1B}[0m"]))));
        self::assertSame(['name' => 'too_short'], $codes($validator->violations($this->submission(['name' => '   ']))), 'Whitespace does not count towards the minimum.');
        self::assertSame(['name' => 'invalid'], $codes($validator->violations($this->submission(['name' => "\xff\xfe"]))), 'Malformed UTF-8 is invalid, never a warning.');

        // Surrounding spaces are tolerated; a CR, LF or tab at either end is a header injection attempt and never trimmed away (R-95-50).
        self::assertSame([], $validator->violations($this->submission(['email' => ' jo@example.org '])));

        foreach (["jo@example.org\r\n", "\njo@example.org", "\rjo@example.org", "jo@example.org\t", "\tjo@example.org ", 'jo@exam ple.org'] as $email) {
            self::assertSame(['email' => 'invalid'], $codes($validator->violations($this->submission(['email' => $email]))), json_encode($email, \JSON_THROW_ON_ERROR));
        }
    }

    public function testExtensionsAppendTheirViolationsAfterTheCoreFields(): void
    {
        $extension = new class() implements ContactFormExtensionInterface {
            public function fields(): array
            {
                return ['company' => ['type' => 'string']];
            }

            public function violations(Submission $submission): array
            {
                return isset($submission->extra['company']) ? [] : [['field' => 'extra.company', 'code' => 'required']];
            }
        };
        $validator = new ContactSubmissionValidator([$extension], requireAcknowledgement: true);

        self::assertSame([['field' => 'consent', 'code' => 'required'], ['field' => 'extra.company', 'code' => 'required']], $validator->violations($this->submission(['consent' => false])));
        self::assertSame([], $validator->violations($this->submission(['extra' => ['company' => 'ACME']])));
    }

    public function testDefaultNoticeIgnoresLegacyAcknowledgementAndEnabledPolicyRequiresStrictTrue(): void
    {
        $notice = new ContactSubmissionValidator([]);
        $required = new ContactSubmissionValidator([], requireAcknowledgement: true);
        $missing = array_diff_key(self::VALID, ['consent' => true]);
        self::assertSame([], $notice->violations(Submission::fromPayload('contact', '', $missing)));
        self::assertSame([['field' => 'consent', 'code' => 'required']], $required->violations(Submission::fromPayload('contact', '', $missing)));

        foreach ([false, true, 'true', 'on', 1, null] as $value) {
            $submission = $this->submission(['consent' => $value]);
            self::assertSame([], $notice->violations($submission));
            self::assertSame(true === $value ? [] : [['field' => 'consent', 'code' => 'required']], $required->violations($submission));
        }
    }

    /** @param array<string, mixed> $overrides */
    private function submission(array $overrides): Submission
    {
        return Submission::fromPayload('contact', '203.0.113.9', $overrides + self::VALID);
    }
}
