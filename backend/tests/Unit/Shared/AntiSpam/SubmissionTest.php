<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\AntiSpam\DuplicateCheck;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\AntiSpam\SubmissionValidator;
use App\Core\Shared\Application\AntiSpam\ValidationCheck;
use App\Tests\Support\RecordingDuplicateGuard;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;

#[Group('critical')]
final class SubmissionTest extends TestCase
{
    private const array PAYLOAD = ['name' => 'Visitor', 'email' => 'V@Example.org', 'subject' => 'Hi', 'message' => 'Hello there, a question.', 'consent' => true, 'locale' => 'de', 'hp' => '', 'ts0' => 1_900_000_000, 'ts' => 1_900_000_100, 'nonce' => '0123456789abcdef0123456789abcdef', 'sig' => 'ab', 'extra' => ['company' => 'ACME', 'budget' => 1200, 'tags' => ['a']]];

    public function testThePayloadOfR3102IsParsedIntoTheSubmission(): void
    {
        $submission = Submission::fromPayload('contact', '203.0.113.9', ['sig' => str_repeat('a', 64), 'challenge' => 'c'] + self::PAYLOAD);

        self::assertSame('contact', $submission->form);
        self::assertSame('203.0.113.9', $submission->client);
        self::assertSame('V@Example.org', $submission->email);
        self::assertSame('', $submission->honeypot);
        self::assertSame([1_900_000_000, 1_900_000_100, '0123456789abcdef0123456789abcdef'], [$submission->token?->ts0, $submission->token?->ts, $submission->token?->nonce]);
        self::assertSame(['name' => 'Visitor', 'subject' => 'Hi', 'message' => 'Hello there, a question.'], $submission->fields);
        self::assertSame(['company' => 'ACME', 'budget' => 1200, 'tags' => ['a']], $submission->extra);
        self::assertSame("Visitor\nHi\nHello there, a question.\nACME", $submission->text());
        self::assertSame(['Visitor', 'Hi', 'Hello there, a question.', 'ACME'], $submission->texts());
        self::assertSame(['a', 'b'], Submission::fromPayload('contact', '', ['message' => 'a', 'extra' => ['message' => 'b']])->texts());
        self::assertSame('c', $submission->challenge);
        self::assertTrue($submission->consent);
        self::assertSame('de', $submission->locale);
    }

    public function testConsentIsTrueOnlyForTheJsonTrueAndTheLocaleIsAStringOrEmpty(): void
    {
        self::assertTrue(Submission::fromPayload('contact', '', ['consent' => true])->consent);

        foreach ([false, null, 'true', 'on', 1, '1', [true], 0] as $value) {
            self::assertFalse(Submission::fromPayload('contact', '', ['consent' => $value])->consent, var_export($value, true));
        }
        self::assertFalse(Submission::fromPayload('contact', '', ['name' => 'no consent key'])->consent);
        self::assertSame('', Submission::fromPayload('contact', '', ['locale' => ['de']])->locale);
        self::assertSame([], Submission::fromPayload('contact', '', ['extra' => 'not an object'])->extra);
        self::assertSame([], Submission::fromPayload('contact', '', ['extra' => [1, 2]])->extra);
        self::assertSame(['k' => null], Submission::fromPayload('contact', '', ['extra' => ['k' => null, 0 => 'dropped']])->extra);
        self::assertSame('', Submission::fromPayload('contact', '', [])->locale);
        self::assertSame('pl', Submission::fromPayload('contact', '', ['locale' => 'pl'])->locale);
    }

    public function testAMalformedOrMissingTokenIsNullAndOddTypesAreHarmless(): void
    {
        self::assertNull(Submission::fromPayload('contact', '', ['ts0' => '01', 'ts' => '1', 'nonce' => 'x', 'sig' => 'y'])->token);
        self::assertNull(Submission::fromPayload('contact', '', ['ts0' => ['1'], 'ts' => '1'])->token);
        self::assertNull(Submission::fromPayload('contact', '', ['ts0' => -1, 'ts' => 1, 'nonce' => str_repeat('a', 32), 'sig' => str_repeat('a', 64)])->token);
        self::assertNull(Submission::fromPayload('contact', '', ['name' => 'x'])->token);
        $odd = Submission::fromPayload('contact', '', ['email' => ['a'], 'hp' => ['filled'], 'name' => ['x'], 'message' => 7, 'challenge' => 1, 3 => 'numeric key']);
        self::assertSame('', $odd->email);
        self::assertSame('filled', $odd->honeypot);
        self::assertSame([], $odd->fields);
        self::assertNull($odd->challenge);
        self::assertSame('0', Submission::fromPayload('contact', '', ['hp' => 0])->honeypot);
    }

    public function testTheClientComesFromTheRequestAndAForgedForwardingHeaderIsIgnoredWithoutATrustedProxy(): void
    {
        $request = Request::create('/api/contact', 'POST', server: ['REMOTE_ADDR' => '198.51.100.7', 'HTTP_X_FORWARDED_FOR' => '203.0.113.1', 'HTTP_X_REAL_IP' => '203.0.113.2', 'HTTP_FORWARDED' => 'for=203.0.113.3']);

        self::assertSame('198.51.100.7', Submission::fromRequest($request, 'contact', self::PAYLOAD)->client);

        Request::setTrustedProxies(['198.51.100.7'], Request::HEADER_X_FORWARDED_FOR);

        try {
            self::assertSame('203.0.113.1', Submission::fromRequest($request, 'contact', self::PAYLOAD)->client);
        } finally {
            Request::setTrustedProxies([], 0);
        }
    }

    public function testTheDuplicateAndValidationStepsAreThinPorts(): void
    {
        $submission = Submission::fromPayload('contact', '203.0.113.9', self::PAYLOAD);
        $keys = new ClientKey('unit-test-secret-0123456789');
        $passing = new RecordingDuplicateGuard();
        $blocking = new RecordingDuplicateGuard(true);
        $validator = new class() implements SubmissionValidator {
            public function violations(Submission $submission): array
            {
                return $submission->consent && 'ACME' === ($submission->extra['company'] ?? null) ? [] : [['field' => 'consent', 'code' => 'required']];
            }
        };

        self::assertNull(new DuplicateCheck($passing, $keys)->check($submission));
        $duplicate = new DuplicateCheck($blocking, $keys)->check($submission);
        self::assertSame(Result::Dropped, $duplicate?->result);
        self::assertSame('duplicate', $duplicate->reason);
        self::assertSame([$keys->hash('203.0.113.9')], $passing->seen);
        self::assertSame([$keys->hash('203.0.113.9')], $blocking->seen);
        // Both ports receive the whole submission, extension values included (R-31-04).
        self::assertSame(['company' => 'ACME', 'budget' => 1200, 'tags' => ['a']], $passing->submissions[0]->extra);
        self::assertNotSame(Submission::fromPayload('contact', '203.0.113.9', ['extra' => ['company' => 'Other']] + self::PAYLOAD)->extra, $submission->extra);

        self::assertNull(new ValidationCheck($validator)->check($submission));
        $invalid = new ValidationCheck($validator)->check(Submission::fromPayload('contact', '203.0.113.9', ['consent' => 'yes'] + self::PAYLOAD));
        self::assertSame(Result::Invalid, $invalid?->result);
        self::assertSame('validation', $invalid->reason);
        self::assertSame([['field' => 'consent', 'code' => 'required']], $invalid->violations);
    }
}
