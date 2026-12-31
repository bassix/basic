<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\DsnParser;
use App\Core\Mail\Application\DsnReport;
use App\Core\Mail\Domain\MailIntentId;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-33-30 and R-33-37: the parser reads our own reports and refuses everything it cannot tie to exactly one of our intents. */
#[Group('critical')]
final class DsnParserTest extends TestCase
{
    public const string INTENT = '019a1111-2222-7333-8444-555566667777';

    /** @return array<string,array{string,string,string,string}> */
    public static function reports(): array
    {
        return [
            'hard 5.1.1'    => ['failed', '5.1.1', 'failed', '5.1.1'],
            'policy 5.7.1'  => ['failed', '5.7.1', 'failed', '5.7.1'],
            'delayed 4.4.1' => ['delayed', '4.4.1', 'delayed', '4.4.1'],
            'relayed 2.0.0' => ['relayed', '2.0.0', 'relayed', '2.0.0'],
        ];
    }

    #[DataProvider('reports')]
    public function testItReadsActionStatusRecipientAndTheIntentOfOurOwnReport(string $action, string $status, string $expectedAction, string $expectedStatus): void
    {
        $report = new DsnParser()->parse(self::dsn($action, $status));

        self::assertNotNull($report);
        self::assertSame([$expectedAction, $expectedStatus, 'ghost@example.com', self::INTENT, '<report-1@mx.example.net>'], [$report->action, $report->status, $report->recipient, $report->intentId, $report->reportMessageId]);
    }

    public function testItReadsTheIdsOfTheOutboxAndTheMarkOnlyIfThereIsOne(): void
    {
        $derived = MailIntentId::derive('contact-confirmation', self::INTENT, 'visitor', 'ghost@example.com');
        $proof = str_repeat('ab', 16);
        $report = new DsnParser()->parse(self::dsn('failed', '5.1.1', intent: $derived, proof: $proof));
        self::assertNotNull($report);
        self::assertSame([$derived, $proof], [$report->intentId, $report->proof]);
        self::assertNull(new DsnParser()->parse(self::dsn('failed', '5.1.1'))?->proof);
        self::assertNull(new DsnParser()->parse(self::dsn('failed', '5.1.1', 'X-Basic-Proof: ' . str_repeat('cd', 16) . "\n", proof: $proof))?->proof, 'Two marks are none.');
    }

    /** @return iterable<string, array{list<string>, string|null}> the Message-IDs of the returned mail, and the one that counts */
    public static function returnedIds(): iterable
    {
        $old = '<' . self::INTENT . '@basic.invalid>';
        $new = '<' . self::INTENT . '@winter-bootsbau.de>';
        $longest = '<' . self::INTENT . '@' . MessageIdTest::domain(216) . '>';

        yield 'the new form alone' => [[$new], $new];

        yield 'the old form alone' => [[$old], $old];

        yield 'the same one twice' => [[$new, '<' . strtoupper(self::INTENT) . '@Winter-Bootsbau.de>'], $new];

        yield 'the old one twice' => [[$old, $old], $old];

        yield 'old and new together' => [[$old, $new], null];

        yield 'new and old together' => [[$new, $old], null];

        yield 'old and new of two mails' => [[$old, '<019a1111-2222-7333-8444-555566668888@winter-bootsbau.de>'], null];

        yield 'one mail at two sites' => [[$new, '<' . self::INTENT . '@other-site.de>'], null];

        yield 'as long as the outbox can hold it' => [[$longest], $longest];

        yield 'one character more is none of ours' => [['<' . self::INTENT . '@' . MessageIdTest::domain(217) . '>'], null];
    }

    /** @param list<string> $returned */
    #[DataProvider('returnedIds')]
    public function testExactlyOneReturnedMessageIdCounts(array $returned, ?string $expected): void
    {
        $lines = implode("\n", array_map(static fn (string $id): string => 'Message-ID: ' . $id, $returned));
        $raw = str_replace('Message-ID: <' . self::INTENT . '@basic.invalid>', $lines, self::dsn('failed', '5.1.1'));
        $alone = new DsnParser()->parse(str_replace('X-Basic-Intent: ' . self::INTENT . "\n", '', $raw));
        self::assertSame([null === $expected ? null : self::INTENT, $expected], [$alone?->intentId, $alone?->messageId]);

        // The id of the mail beside them does not decide between two names, and a foreign one is told apart.
        $beside = new DsnParser()->parse($raw);
        self::assertSame([$expected, null === $expected && 1 === \count($returned)], [$beside?->messageId, true === $beside?->foreignMessageId]);
    }

    /**
     * Every pair of places that name the original mail, unfolded and folded. The same name in both counts; another mail, and
     * the same mail under another Message-ID, make the report count for nothing. A Message-ID that is none of ours is told apart, because a relay can have put it there.
     *
     * @return iterable<string, array{0: array<string, string>, 1: bool, 2?: bool}>
     */
    public static function places(): iterable
    {
        $other = '019a1111-2222-7333-8444-555566668888';
        [$new, $old] = ['<' . self::INTENT . '@winter-bootsbau.de>', '<' . self::INTENT . '@basic.invalid>'];
        // part and header => whether it holds a whole Message-ID
        $places = [
            'message/rfc822 X-Basic-Intent'                 => false,
            'message/delivery-status Original-Envelope-Id'  => false,
            'message/rfc822 Message-ID'                     => true,
            'text/rfc822-headers Message-ID'                => true,
            'text/plain Message-ID'                         => true,
            'message/delivery-status X-Original-Message-ID' => true,
            'message/delivery-status Original-Message-ID'   => true,
            'head X-Original-Message-ID'                    => true,
        ];

        foreach ([': ' => 'unfolded', ":\n " => 'folded'] as $colon => $form) {
            foreach (array_keys($places) as $index => $first) {
                foreach (\array_slice($places, $index + 1, null, true) as $second => $whole) {
                    $begin = $places[$first] ? $new : self::INTENT;
                    $pair = $form . ': ' . $first . ' and ' . $second;

                    yield $pair . ', the same' => [[$first . $colon => $begin, $second . $colon => $whole ? $new : self::INTENT], true];

                    yield $pair . ', another mail' => [[$first . $colon => $begin, $second . $colon => $whole ? str_replace(self::INTENT, $other, $new) : $other], false];

                    if ($whole) {
                        // Beside the id alone a relay can have put it there; beside another Message-ID it is a second one.
                        yield $pair . ', none of ours' => [[$first . $colon => $begin, $second . $colon => '<a-letter@example.net>'], !$places[$first], !$places[$first]];
                    }

                    if ($places[$first] && $whole) {
                        yield $pair . ', two of a relay' => [['message/rfc822 X-Basic-Intent: ' => self::INTENT, $first . $colon => '<first@relay.example.net>', $second . $colon => '<second@relay.example.net>'], false];

                        yield $pair . ', one of a relay' => [['message/rfc822 X-Basic-Intent: ' => self::INTENT, $first . $colon => '<first@relay.example.net>', $second . $colon => '<first@relay.example.net>'], true, true];

                        yield $pair . ', another form' => [[$first . $colon => $begin, $second . $colon => $old], false];
                    }
                }
            }
        }

        foreach (['message/rfc822 Message-ID', 'message/delivery-status X-Original-Message-ID', 'message/delivery-status Original-Message-ID'] as $place) {
            yield $place . ', a space before the colon' => [['text/rfc822-headers Message-ID: ' => $new, $place . ' : ' => $old], false];

            yield $place . ', behind a bare carriage return' => [['text/rfc822-headers Message-ID: ' => $new . "\r" . substr($place, (int) strpos($place, ' ') + 1) . ': ' . $old], false];

            yield $place . ', folded over an empty line of spaces' => [['text/rfc822-headers Message-ID: ' => $new, $place . ":\n \n " => $old], false];

            yield $place . ', our id at another host beside the bare id' => [['message/rfc822 X-Basic-Intent: ' => self::INTENT, $place . ': ' => $new], true];

            yield $place . ', two of a relay that differ in a capital letter' => [['message/rfc822 X-Basic-Intent: ' => self::INTENT, $place . ': ' => '<Ab@relay.example.net>', 'text/rfc822-headers Message-ID: ' => '<ab@relay.example.net>'], false];
        }

        yield 'a server that drops the brackets' => [['message/rfc822 Message-ID: ' => $new, 'message/delivery-status X-Original-Message-ID: ' => trim($old, '<>')], false];

        yield 'the thread of the returned mail is no name of it' => [['message/rfc822 Message-ID: ' => $new, 'message/rfc822 References: ' => str_replace(self::INTENT, $other, $new)], true];
    }

    /** @param array<string, string> $named part, header and what stands between header and value => value */
    #[DataProvider('places')]
    public function testEveryPlaceThatNamesTheMailHasToNameTheSame(array $named, bool $counts, bool $foreign = false): void
    {
        $lines = ['head' => '', 'text/plain' => '', 'message/delivery-status' => '', 'text/rfc822-headers' => '', 'message/rfc822' => ''];

        foreach ($named as $place => $value) {
            [$part, $header] = explode(' ', $place, 2);
            $lines[$part] .= $header . $value . "\n";
        }
        $report = new DsnParser()->parse("From: MAILER-DAEMON@mx.example.net\nMessage-ID: <report-1@mx.example.net>\n{$lines['head']}\n"
            . "--b\nContent-Type: text/plain\n\nThe message could not be delivered.\n\n{$lines['text/plain']}\n"
            . "--b\nContent-Type: message/delivery-status\n\nReporting-MTA: dns; mx.example.net\n{$lines['message/delivery-status']}\nFinal-Recipient: rfc822; ghost@example.com\nAction: failed\nStatus: 5.1.1\n\n"
            . "--b\nContent-Type: text/rfc822-headers\n\n{$lines['text/rfc822-headers']}Subject: Hello\n\n"
            . "--b\nContent-Type: message/rfc822\n\n{$lines['message/rfc822']}Subject: Hello\n\n--b--\n");
        self::assertSame($counts ? [self::INTENT, $foreign, '<report-1@mx.example.net>'] : [null, null, null], [$report?->intentId, $report?->foreignMessageId, $report?->reportMessageId]);
    }

    /**
     * Every field that names the mail holds exactly one identifier, or the report counts for nothing. The values are put
     * together from identifiers, brackets, comments and what may stand between, before and behind them.
     */
    public function testAFieldHoldsExactlyOneIdentifierOrTheReportCountsForNothing(): void
    {
        $mail = self::INTENT;
        $fields = [
            'Message-ID'            => [$mail . '@winter-bootsbau.de', $mail . '@basic.invalid', 'copy+' . $mail . '@winter-bootsbau.de', $mail . '.2@winter-bootsbau.de', 'relay-1@[192.0.2.1]', 'no-host'],
            'X-Original-Message-ID' => [$mail . '@winter-bootsbau.de', 'relay-1@relay.example.net'],
            'Original-Message-ID'   => [$mail . '@winter-bootsbau.de', 'relay-1@relay.example.net'],
            'X-Basic-Intent'        => [$mail, '019a1111-2222-7333-8444-555566668888', 'copy-' . $mail, $mail . '-2'],
            'Original-Envelope-Id'  => [$mail, $mail . '-2'],
        ];
        $forms = static fn (string $name): array => ['<' . $name . '>', $name];
        $wrong = [];
        $read = 0;

        foreach ($fields as $field => $names) {
            $whole = str_ends_with($field, 'Message-ID');
            // The bare id stands beside a Message-ID, a Message-ID beside the bare id.
            $beside = $whole ? 'X-Basic-Intent: ' . $mail : 'Message-ID: <' . $mail . '@winter-bootsbau.de>';
            $values = ['' => null, ' ' => null, '(nothing)' => null, '<>' => false, '< >' => false, ',' => false, 'unknown at this server' => false];

            foreach ($names as $name) {
                foreach ($forms($name) as $form) {
                    foreach (['%s', '  %s ', "\n %s", '%s (added by mx.example.net)', '(a (nested \\) one) here) %s', "%s\n (in the next line)"] as $around) {
                        $values[\sprintf($around, $form)] = $name;
                    }

                    foreach (['see %s', '%s see', '"%s"', '%s,', ',%s', '%s;', '%s.>', '<%s', '%s>', '(%s', '%s)', "%s\u{a0}x", str_repeat('(', 60000) . str_repeat(')', 60000) . '%s'] as $around) {
                        $values[\sprintf($around, $form)] = false;
                    }

                    // Two are never one, not even the same one twice.
                    foreach ($names as $second) {
                        foreach ($forms($second) as $other) {
                            foreach ([' ', '', ',', ', ', ';', "\n ", ' (and) ', '(and)'] as $between) {
                                // Without a bracket, a blank and a second @ they are one word, and nobody can see that it was two.
                                if ('' !== $between || str_contains($form . $other, '<') || substr_count($form . $other, '@') > 1) {
                                    $values[$form . $between . $other] = false;
                                }
                            }
                        }
                    }
                }
            }

            foreach ($values as $value => $name) {
                $report = new DsnParser()->parse(str_replace(['Message-ID: <' . $mail . "@basic.invalid>\n", 'X-Basic-Intent: ' . $mail . "\n"], [$field . ': ' . $value . "\n", $beside . "\n"], self::dsn('failed', '5.1.1')));
                $ours = \in_array($name, [$mail . '@winter-bootsbau.de', $mail . '@basic.invalid'], true);
                $expected = match (true) {
                    false === $name, !$whole && null !== $name && $mail !== $name => null,
                    $whole                                                        => [$mail, $ours ? '<' . $name . '>' : null, null !== $name && !$ours],
                    default                                                       => [$mail, '<' . $mail . '@winter-bootsbau.de>', false],
                };
                ++$read;

                if ($expected !== ($report instanceof DsnReport ? [$report->intentId, $report->messageId, $report->foreignMessageId] : null)) {
                    $wrong[] = $field . ': ' . substr($value, -120);
                }
            }
        }
        self::assertSame([], $wrong);
        self::assertGreaterThan(1500, $read);
    }

    public function testAMessageIdThatStandsAloneIsHandedOnWhole(): void
    {
        $parser = new DsnParser();
        $form = static fn (string $domain, string $line = ''): string => str_replace(['@basic.invalid>', 'X-Basic-Intent: ' . self::INTENT . "\n"], ['@' . $domain . '>', $line], self::dsn('failed', '5.1.1'));

        $report = $parser->parse($form('Winter-Bootsbau.de'));
        self::assertSame([self::INTENT, '<' . self::INTENT . '@winter-bootsbau.de>'], [$report?->intentId, $report?->messageId]);
        self::assertSame('<' . self::INTENT . '@basic.invalid>', $parser->parse($form('basic.invalid'))?->messageId, 'The old form as well.');
        self::assertSame('<' . self::INTENT . '@winter-bootsbau.de>', $parser->parse($form('winter-bootsbau.de', 'X-Basic-Intent: ' . self::INTENT . "\n"))?->messageId, 'Beside the id as well: it has to be the one that went out.');
        self::assertNull($parser->parse($form('winter-bootsbau.de', "Message-ID: <019a1111-2222-7333-8444-555566668888@winter-bootsbau.de>\n")), 'two mails');
        self::assertNull($parser->parse(str_replace(['<report-1@mx.example.net>', '<' . self::INTENT . '@winter-bootsbau.de>'], ['<' . self::INTENT . '@mx.example.net>', '<foreign@example.net>'], $form('winter-bootsbau.de'))), 'the Message-ID of the report itself');
        self::assertSame(['<' . self::INTENT . '@winter-bootsbau.de>'], $parser->messageIds($form('winter-bootsbau.de') . 'References: <' . self::INTENT . '@Winter-Bootsbau.de>'));
        self::assertCount(5, $parser->messageIds(implode("\n", array_map(static fn (int $n): string => \sprintf('<019a1111-2222-7333-8444-%012d@a.de>', $n), range(1, 50)))), 'Each one is a look into the outbox.');
    }

    public function testItRefusesUnmatchableAndMixedUpInput(): void
    {
        $parser = new DsnParser();
        $other = '019a1111-2222-7333-8444-555566668888';

        self::assertNull($parser->parse(''), 'empty');
        self::assertNull($parser->parse(str_repeat('a', DsnParser::MAX_BYTES + 1)), 'oversized');
        self::assertNull($parser->parse("Subject: hello\n\nNo report here. Status: 5.1.1"), 'no report fields');
        self::assertNull($parser->parse(self::dsn('failed', '5.1.1', "X-Basic-Intent: {$other}\n")), 'two different intent IDs');
        self::assertNull($parser->parse(str_replace('<' . self::INTENT . '@basic.invalid>', '<foreign@example.net>', str_replace('X-Basic-Intent: ' . self::INTENT, '', self::dsn('failed', '5.1.1')))), 'no intent of ours');
        self::assertNull($parser->parse(self::dsn('failed', '5.1.1') . "Final-Recipient: rfc822; second@example.com\n"), 'two recipients');
        self::assertNull($parser->parse(self::dsn('failed', '5.1.1') . "Final-Recipient: rfc822;\n second@example.com\n"), 'the second one in the next line');
    }

    public static function dsn(string $action, string $status, string $extra = '', string $recipient = 'ghost@example.com', string $intent = self::INTENT, string $reportId = 'report-1', string $proof = ''): string
    {
        return "From: MAILER-DAEMON@mx.example.net\nMessage-ID: <{$reportId}@mx.example.net>\nContent-Type: multipart/report; report-type=delivery-status\n\n"
            . "--b\nContent-Type: text/plain\n\nThe message could not be delivered.\n\n"
            . "--b\nContent-Type: message/delivery-status\n\nReporting-MTA: dns; mx.example.net\n\nFinal-Recipient: rfc822; {$recipient}\nAction: {$action}\nStatus: {$status}\nDiagnostic-Code: smtp; 550 5.1.1 no such user\n\n"
            . "--b\nContent-Type: message/rfc822\n\nMessage-ID: <{$intent}@basic.invalid>\nX-Basic-Intent: {$intent}\n" . ('' === $proof ? '' : "X-Basic-Proof: {$proof}\n") . "{$extra}Subject: Hello\n\n--b--\n";
    }
}
