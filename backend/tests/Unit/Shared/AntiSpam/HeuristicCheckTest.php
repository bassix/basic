<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\HeuristicCheck;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Tests\Support\FixedAntiSpamSettings;
use App\Tests\Support\Submissions;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class HeuristicCheckTest extends TestCase
{
    use Submissions;

    public function testMoreThanTwoLinksAreSpamAndTwoAreNot(): void
    {
        $check = new HeuristicCheck(new FixedAntiSpamSettings());

        self::assertNull($check->check(self::submission('s', 1, message: 'See https://a.example and http://b.example for details.')));
        $verdict = $check->check(self::submission('s', 1, message: 'See https://a.example, HTTP://b.example and www.c.example now.'));
        self::assertSame(Result::Spam, $verdict?->result);
        self::assertSame('links', $verdict->reason);
    }

    public function testShoutingIsSpamOnlyInALongFreeTextTogetherWithALink(): void
    {
        $check = new HeuristicCheck(new FixedAntiSpamSettings());
        $shouting = 'BUY NOW!!! BEST PRICE 100% GUARANTEED.';

        // Shouting alone decides nothing (R-95-13, revised 2026-10-29): the admin is not needed to release it.
        self::assertNull($check->check(self::submission('s', 1, message: $shouting)));
        self::assertNull($check->check(self::submission('s', 1, message: 'Hello, is the OFFER still valid? Thanks, J. https://a.example')));
        // A message of 20+ uppercase letters and no lowercase one plus one link is spam; non-ASCII letters count.
        $verdict = $check->check(self::submission('s', 1, message: $shouting . ' https://a.example'));
        self::assertSame(Result::Spam, $verdict?->result);
        self::assertSame('uppercase', $verdict->reason);
        self::assertSame('uppercase', $check->check(self::submission('s', 1, message: 'GRÜSSE AUS ÖSTERREICH UND WIEN www.a.example'))?->reason);
        // Fewer than 20 letters stay a short value, even with a link; digits and signs are no letters.
        self::assertNull($check->check(self::submission('s', 1, message: 'SEE MY SITE: https://a.example')));
        self::assertNull($check->check(self::submission('s', 1, message: '+49 221 4710567 / 2031-03-04 https://a.example')));
    }

    public function testNameAndSubjectAreNeverJudgedByCase(): void
    {
        $check = new HeuristicCheck(new FixedAntiSpamSettings());
        $message = 'Hello, I would like an offer for a new website: https://a.example';

        foreach ([['name' => 'JD', 'subject' => 'SEO'], ['name' => 'Visitor', 'subject' => 'QA T-16'], ['name' => 'KLAUS MUSTERMANN AUS OBERAMMERGAU', 'subject' => 'ANFRAGE ZU IHREM ANGEBOT FÜR SEO']] as $fields) {
            self::assertNull($check->check(new Submission('contact', '', '', '', null, $fields + ['message' => $message])), implode(' / ', $fields));
        }
    }

    public function testUncasedScriptsAreNotShouting(): void
    {
        $check = new HeuristicCheck(new FixedAntiSpamSettings());

        // Arabic, Chinese and Japanese have no uppercase letter; without one nothing shouts, with or without a link.
        foreach (['مرحبا، أود معرفة المزيد عن عرضكم وخدماتكم.', '你好，我想了解更多关于你们服务的信息。', 'こんにちは、詳細を教えてください。'] as $message) {
            self::assertNull($check->check(self::submission('s', 1, message: $message)), $message);
            self::assertNull($check->check(self::submission('s', 1, message: $message . ' https://a.example')), $message);
        }
        self::assertNull($check->check(new Submission('contact', '', '', '', null, ['name' => 'محمد', 'message' => 'こんにちは、詳細を教えてください。 https://a.example'])));
        // Uppercase letters next to an uncased script still shout.
        self::assertSame('uppercase', $check->check(self::submission('s', 1, message: '你好 BUY NOW AT THE BEST PRICE https://a.example'))?->reason);
    }

    public function testAConfiguredSpamWordMatchesAsAWholeWordOrPhraseCaseInsensitively(): void
    {
        $check = new HeuristicCheck(new FixedAntiSpamSettings(spamWords: ['casino', 'cheap pills', 'ca$h']));

        self::assertNull($check->check(self::submission('s', 1, message: 'Our Casinos Ltd. rebranding needs a new website, pills aside.')));
        self::assertNull(new HeuristicCheck(new FixedAntiSpamSettings())->check(self::submission('s', 1, message: 'Free casino chips for everyone, cheap pills too.')));

        foreach (['Visit the CASINO tonight.', 'Order Cheap Pills here.', 'Win ca$h fast.', "Line one.\ncasino\nLine three."] as $message) {
            $verdict = $check->check(self::submission('s', 1, message: $message));
            self::assertSame(Result::Spam, $verdict?->result, $message);
            self::assertSame('spam_word', $verdict->reason);
        }
    }

    public function testExtensionValuesAreScannedTooAndNeverHideAField(): void
    {
        $check = new HeuristicCheck(new FixedAntiSpamSettings(spamWords: ['casino']));
        $spammy = ['name' => 'Visitor', 'message' => 'casino https://a.example https://b.example https://c.example'];

        // `extra.message` must not replace `fields.message` in the scanned text.
        self::assertSame('links', $check->check(new Submission('contact', '', '', '', null, $spammy, extra: ['message' => 'An ordinary request.']))?->reason);
        self::assertSame('spam_word', $check->check(new Submission('contact', '', '', '', null, ['message' => 'Casino tonight?'], extra: ['message' => 'An ordinary request.']))?->reason);
        // The uppercase and spam word rules cover string extension values; other types are ignored.
        self::assertSame('uppercase', $check->check(new Submission('contact', '', '', '', null, ['message' => 'An ordinary request.'], extra: ['notes' => 'BUY NOW AT THE BEST PRICE www.a.example']))?->reason);
        self::assertNull($check->check(new Submission('contact', '', '', '', null, ['message' => 'An ordinary request, see https://a.example'], extra: ['code' => 'SKU-AB12'])));
        self::assertSame('spam_word', $check->check(new Submission('contact', '', '', '', null, ['message' => 'An ordinary request.'], extra: ['notes' => 'free casino chips']))?->reason);
        self::assertNull($check->check(new Submission('contact', '', '', '', null, ['message' => 'An ordinary request.'], extra: ['notes' => 'Fine, thanks.', 'budget' => 1200, 'flags' => ['CASINO']])));
    }

    public function testALinkCountIsEvaluatedBeforeSpamWordsAndSpamWordsBeforeUppercase(): void
    {
        $check = new HeuristicCheck(new FixedAntiSpamSettings(spamWords: ['casino']));

        self::assertSame('links', $check->check(self::submission('s', 1, message: 'CASINO NIGHT FOR EVERYONE https://a.example https://b.example https://c.example'))?->reason);
        self::assertSame('spam_word', $check->check(self::submission('s', 1, message: 'CASINO NIGHT FOR EVERYONE https://a.example'))?->reason);
    }
}
