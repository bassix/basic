<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailErrorText;
use App\Core\Shared\Application\MailConfiguration;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MailErrorTextTest extends TestCase
{
    /** @return iterable<string, array{0: string, 1: string, 2?: string}> what servers answer, what of it is written down, and to whom the mail went */
    public static function answers(): iterable
    {
        yield 'Postfix' => ['550 5.1.1 <zelda.quist@example.org>: Recipient address rejected: User unknown in local recipient table', '550 5.1.1 <[address]>: Recipient address rejected: User unknown in local recipient table'];

        yield 'capitals' => ['550 No such user Zelda.Quist@Example.ORG here', '550 No such user [address] here'];

        yield 'only the name of the mailbox' => ["554 delivery error: dd This user doesn't have an account (zelda.quist)", "554 delivery error: dd This user doesn't have an account ([address])"];

        yield 'with and without the tag' => ['550 zelda.quist: unknown, sent for zelda.quist+shop', '550 [address]: unknown, sent for [address]', 'zelda.quist+shop@example.org'];

        yield 'in a link' => ['550 see https://mx.example.net/why?rcpt=zelda.quist%40example.org&ip=192.0.2.1', '550 see https://mx.example.net/[address]'];

        yield 'in an envelope sender' => ['550 bounce-zelda.quist=example.org@lists.example.net refused', '550 [address] refused'];

        yield 'somebody else' => ['553 sender noreply@example.net not allowed to relay for ümit@bücher.example', '553 sender [address] not allowed to relay for [address]'];

        yield 'a name in quotes' => ['550 <"zelda quist"@example.org> refused', '550 <[address]> refused', '"zelda quist"@example.org'];

        yield 'somebody else in quotes' => ['550 forwarded to <"Jane Doe"@example.net> failed', '550 forwarded to <[address]> failed'];

        yield 'quotes inside the quotes' => ['550 forwarded to "Jane \\"JD\\" Doe"@example.net failed', '550 forwarded to [address] failed'];

        yield 'the name before the address' => ['550 forwarded to "Jane Doe" <jane.doe@example.net> failed', '550 forwarded to <[address]> failed'];

        yield 'the mailer quotes the server' => ['Expected response code "250" but got code "550", with message "550 5.1.1 <jane.doe@example.net> unknown".', 'Expected response code "250" but got code "550", with message "550 5.1.1 <[address]> unknown".'];

        yield 'an apostrophe in the name' => ["550 'jane.o'doe@example.net' unknown", '550 [address] unknown'];

        yield 'xtext' => ['550 rfc822;jane+2Edoe+2Bshop+40example.net unknown', '550 rfc822;[address] unknown'];

        yield 'encoded twice' => ['550 see https://mx.example.net/why?rcpt=jane.doe%2540example.net&ip=192.0.2.1', '550 see https://mx.example.net/[address]'];

        yield 'in the middle of a link' => ['550 (see https://mx.example.net:8443/u/jane.doe@example.net/why?id=1).', '550 (see https://mx.example.net:8443/[address]).'];

        yield 'in front of the host of a link' => ['550 see https://jane.doe@example.net/why for more', '550 see https://[address] for more'];

        yield 'a link over two lines' => ["550-5.1.1 see https://mx.example.net/why?rcpt=jane.doe%40\r\n550 5.1.1 example.net for more", '550-5.1.1 see https://mx.example.net/[address] for more'];

        yield 'a host without a dot' => ['550 <jane.doe@mailhost> and [jane.doe@mailhost] and jane.doe@[192.0.2.7] unknown', '550 <[address]> and [[address]] and [address] unknown'];

        yield 'a command without a host' => ['550 RCPT TO:<jane.doe> refused', '550 RCPT TO:<[address]> refused'];

        yield 'a route' => ['550 <@relay.example,@b.example:jane.doe@example.net> refused', '550 <[address]> refused'];

        yield 'a new line behind the @' => ["550-5.1.1 forwarded to jane.doe@\r\n550 5.1.1 example.net failed", '550-5.1.1 forwarded to [address] failed'];

        yield 'a new line before the @' => ["550-forwarded to jane.doe\r\n550 @example.net failed", '550-forwarded to [address] failed'];

        yield 'a new line in the name' => ["550-5.1.1 forwarded to jane.\r\n550 5.1.1 doe@example.net failed", '550-5.1.1 forwarded to [address] failed'];

        yield 'a new line before a joint of the name' => ["550-forwarded to jane\r\n550 .doe@example.net failed", '550-forwarded to [address] failed'];

        yield 'a new line in a word of the name' => ["550-forwarded to jane.d\r\n550 oe@example.net failed", '550-forwarded to [address] failed'];

        yield 'a new line before the address' => ["550-5.1.1 The mailbox does not exist\r\n550 5.1.1 jane.doe@example.net", "550-5.1.1 The mailbox does not exist\r\n550 5.1.1 [address]"];

        yield 'a new line in the host' => ["550-forwarded to jane.doe@exam\r\n550 ple.net failed", '550-forwarded to [address] failed'];

        yield 'new lines anywhere in brackets' => ["550-5.1.1 forwarded to <jane.d\r\n550-5.1.1 oe@exam\r\n550 5.1.1 ple.net> failed", '550-5.1.1 forwarded to <[address]> failed'];

        yield 'new lines anywhere in hers' => ["550-5.1.1 zelda.qu\r\n550-5.1.1 ist@example.org is zelda.\r\n550 5.1.1 quist", '550-5.1.1 [address] is [address]'];

        yield 'several lines about nobody' => ["550-5.1.1 The account does not exist. Please try\r\n550-5.1.1 double-checking it (5 > 3 and a < b).\r\n550 5.1.1 https://support.example.com/mail/?p=NoSuchUser abc - gsmtp", "550-5.1.1 The account does not exist. Please try\r\n550-5.1.1 double-checking it (5 > 3 and a < b).\r\n550 5.1.1 https://support.example.com/mail/?p=NoSuchUser abc - gsmtp"];

        yield 'nobody' => ['421 4.7.0 Try again later, closing connection.', '421 4.7.0 Try again later, closing connection.'];

        yield 'bytes that are no text' => ["550 \xff <zelda.quist@example.org>", '550 ? <[address]>'];

        yield 'a longer name that is not hers' => ['550 zelda.quistberg is somebody else', '550 zelda.quistberg is somebody else'];
    }

    #[DataProvider('answers')]
    public function testTheAnswerOfAServerStaysWithoutTheAddress(string $answer, string $kept, string $address = 'zelda.quist@example.org'): void
    {
        self::assertSame($kept, MailErrorText::withoutAddresses($answer, $address));
    }

    /**
     * Not a list of characters somebody thought of: the address check of the application says which ones a name can hold, and
     * none of them keeps a piece of the name.
     */
    public function testNoCharacterOfAValidNameKeepsAPieceOfIt(): void
    {
        $valid = [];

        foreach (range(0x20, 0x7E) as $code) {
            $character = \chr($code);

            foreach ([$character . 'janedoe', 'jane' . $character . 'doe', 'janedoe' . $character] as $name) {
                if (!MailConfiguration::isAddress($name . '@example.net')) {
                    continue;
                }
                $valid[$character] = true;

                foreach (['@', '%40', '%2540', '=40', '+40', '&#64;', '&#x40;'] as $at) {
                    $address = $name . $at . 'example.net';
                    self::assertSame('550 forwarded to [address] failed', MailErrorText::withoutAddresses('550 forwarded to ' . $address . ' failed', 'other@example.org'), $address);
                    self::assertSame('550 <[address]>: unknown', MailErrorText::withoutAddresses('550 <' . $address . '>: unknown', 'other@example.org'), $address);
                    self::assertSame('550 see https://mx.example.org/[address]', MailErrorText::withoutAddresses('550 see https://mx.example.org/why?rcpt=' . $address, 'other@example.org'), $address);
                }
            }
        }
        self::assertSame('!#$%&\'*+-./0123456789=?ABCDEFGHIJKLMNOPQRSTUVWXYZ^_`abcdefghijklmnopqrstuvwxyz{|}~', implode('', array_map(strval(...), array_keys($valid))));
    }

    /** A server decides how long its answer is and what it looks like. */
    public function testNoAnswerKeepsTheWorkerBusy(): void
    {
        $start = hrtime(true);

        foreach (['a', '<a', '"a', "a.\r\n", 'a@', "\r\n", ' ', '+40', '<@', 'https://a', '"a"', 'a."', 'a ', '=', "a\r\n", 'a://@'] as $piece) {
            MailErrorText::withoutAddresses(str_repeat($piece, 100_000), 'zelda.quist@example.org');
        }
        self::assertLessThan(5, (hrtime(true) - $start) / 1e9);
    }

    public function testAnAddressThatNobodyNamedGoesToo(): void
    {
        self::assertSame('no [address], user zelda.quist', MailErrorText::withoutAddresses('no zelda.quist@example.org, user zelda.quist'));
        self::assertSame('', MailErrorText::withoutAddresses(''));
    }
}
