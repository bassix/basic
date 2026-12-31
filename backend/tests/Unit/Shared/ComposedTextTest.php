<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Blog\Domain\PostTranslation;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Contact\Application\ContactSubmissionValidator;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Newsletter\Application\ManageLists;
use App\Core\Newsletter\Domain\Segment;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\Records\RecordNames;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Domain\TreeRoot;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ComposedTextTest extends TestCase
{
    public function testTitlesLabelsAndTheirSearchTextAgree(): void
    {
        $raw = "Cafe\u{0301} ①";
        $page = new PageTranslation('fr', $raw, 'cafe');
        $post = new PostTranslation('00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fr', $raw, 'cafe', '', $raw);
        $tree = new TreeRoot('test', 'test', 'navigation', ['fr' => $raw]);

        self::assertSame(['Café ①', 'Café ①', 'Café ①'], [$page->title, $post->title, $tree->labels['fr']]);
        self::assertSame("café ①\ncafe", $post->searchText);
        self::assertSame('café ① ', $page->searchText());
        self::assertSame($raw, $post->bodyMarkdown);
    }

    public function testOnlyDeclaredDisplayColumnsChangeOnImport(): void
    {
        $table = new RecordTable('Example', 'sample', 'id name:nfc label:nfc value');
        $raw = "Cafe\u{0301}";
        $row = ['id' => $raw, 'name' => $raw, 'label' => null, 'value' => $raw];

        self::assertSame(array_replace($row, ['name' => 'Café']), $table->complete($row));
    }

    public function testOnlyNamedJsonMembersChange(): void
    {
        $raw = '[{ "name": "Jose\u0301", "address": "Jose\u0301" }]';
        self::assertSame($raw, RecordNames::compose($raw, 'company'));
        self::assertSame([['name' => 'José', 'address' => "Jose\u{0301}"]], json_decode(RecordNames::compose($raw, 'name'), true));
    }

    public function testJsonCompositionPreservesEveryOtherToken(): void
    {
        $raw = '{"na\u006de" : "Jose\u0301", "id":9223372036854775809, "nested":{"name":"Jose\u0301"}, "note":"\"name\":{}", "rate":1.00}';
        $expected = str_replace(' : "Jose\u0301"', ' : "José"', $raw);

        self::assertSame($expected, RecordNames::compose($raw, 'name'));
        self::assertSame("[$expected,$expected]", RecordNames::compose("[$raw,$raw]", 'name'));
    }

    public function testBothInputAndStoredNamesRespectTheLimit(): void
    {
        foreach (["e\u{0301}", "\u{0344}"] as $raw) {
            $errors = [];
            self::assertNull(PersonInput::text('firstName', $raw, 1, $errors));
            self::assertSame([['field' => 'firstName', 'code' => 'too_long']], $errors);
        }
    }

    public function testContactLimitsApplyBeforeAndAfterComposition(): void
    {
        $validator = new ContactSubmissionValidator([]);
        $check = static fn (string $name, string $subject): array => $validator->violations(new Submission('contact', '', 'user@example.org', '', null, ['name' => $name, 'subject' => $subject, 'message' => 'A long message']));
        $name = str_repeat('q', 99);
        $subject = str_repeat('q', 149);
        self::assertSame([], $check($name . 'é', $subject . 'é'));

        foreach (["\u{0344}", "e\u{0301}"] as $suffix) {
            self::assertSame([['field' => 'name', 'code' => 'too_long'], ['field' => 'subject', 'code' => 'too_long']], $check($name . $suffix, $subject . $suffix));
        }
    }

    public function testDirectContactWriteAlsoRefusesAnExpandingSubject(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new ContactRequest('id', 'Name', 'user@example.org', str_repeat('q', 149) . "\u{0344}", 'A long message', 'en', ContactRequestStatus::New, '', '', [], new \DateTimeImmutable());
    }

    public function testNewsletterNamesCannotExpandPastTheirLimits(): void
    {
        self::assertNull(ManageLists::names(['en' => str_repeat('q', 79) . "\u{0344}"], ['en']));
        $segment = new Segment('id', 'Original', [], new \DateTimeImmutable());
        $this->expectException(\InvalidArgumentException::class);
        $segment->change(str_repeat('q', 119) . "\u{0344}", []);
    }

    public function testTeamReplyPreservesLegacySnapshotsAtTheColumnLimits(): void
    {
        $title = str_repeat('q', 199) . "\u{0344}";
        $name = str_repeat('q', 99) . "\u{0344}";
        $reply = new Comment('id', 'post', $title, 'en', 'root', AuthorKind::Team, null, $name, null, 'Reply', '', CommentStatus::Approved, new \DateTimeImmutable());
        self::assertSame([$title, $name], [$reply->postTitle, $reply->authorName]);
    }
}
