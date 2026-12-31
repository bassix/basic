<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Comment\Application\CommentInput;
use App\Core\Comment\Application\CommentPolicy;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Shared\Application\AntiSpam\ChallengeCheck;
use App\Core\Shared\Application\AntiSpam\HeuristicCheck;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\CommentApiFixture;
use App\Tests\Support\FixedAntiSpamSettings;
use App\Tests\Support\FixedClock;
use App\Tests\Support\RecordingChallengeVerifier;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Types\Types;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;

#[Group('critical')]
#[Group('content-v4')]
final class GuestCommentTest extends ApiTestCase
{
    use CommentApiFixture;
    use StaffAccounts;

    public function testFiveAdmissionVerdictsHaveTheSameReceiptButOnlyPendingAndSpamStoreRows(): void
    {
        $payloads = [
            $this->payload(['hp' => 'filled', 'sig' => 'invalid']),
            $this->payload(self::forge(self::now(), self::now(), 'comment')),
            $this->payload(),
            $this->payload(),
            $this->payload(['message' => 'See https://one.invalid https://two.invalid https://three.invalid']),
        ];
        $expectedRows = [0, 0, 1, 1, 2];

        foreach ($payloads as $index => $payload) {
            $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $payload]);
            self::assertSame(202, $response->getStatusCode());
            self::assertSame(['status' => 'accepted'], $response->toArray());
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            self::assertArrayNotHasKey('content-location', $response->getHeaders());
            self::assertSame($expectedRows[$index], (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
            self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        }
        self::assertSame(['pending', 'spam'], $this->db->fetchFirstColumn('SELECT status FROM post_comment ORDER BY id'));
        self::assertSame([], $this->client->request('GET', $this->listUrl())->toArray()['items']);
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM contact_request'));
    }

    public function testGuestNamesKeepTheirSixtyCharacterLimit(): void
    {
        $name = str_repeat('李', CommentInput::NAME_MAX);
        $invalid = $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload(['name' => $name . '李']),
        ]);
        self::assertSame(422, $invalid->getStatusCode());
        self::assertSame([['field' => 'name', 'code' => 'too_long']], $invalid->toArray(false)['violations']);
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        $valid = $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload(['name' => $name]),
        ]);
        self::assertSame(202, $valid->getStatusCode());
        self::assertSame($name, $this->db->fetchOne('SELECT author_name FROM post_comment'));
    }

    public function testNormalizedInputIsStoredAsTextAndTheAuditContainsOnlyStateMetadata(): void
    {
        $message = "<script>alert(1)</script>\u{202e}\u{200b}\n\n\n\n\ne\u{0301}";
        $response = $this->client->request('POST', '/api/comments/submissions', [
            'json'    => $this->payload(['message' => $message, 'name' => "An\u{200b}na"]),
            'headers' => ['Cookie' => 'PHPSESSID=private-session-canary'],
        ]);
        self::assertSame(202, $response->getStatusCode());
        $row = $this->db->fetchAssociative('SELECT * FROM post_comment');
        self::assertIsArray($row);
        self::assertSame("<script>alert(1)</script>\n\n\né", $row['message']);
        self::assertSame('Anna', $row['author_name']);
        self::assertSame('guest', $row['author_kind']);
        self::assertNull($row['account_id']);
        self::assertArrayNotHasKey('ip_hash', $row);
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders());
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $audit = array_values(array_filter(
            $logs->getRecords(),
            static fn (\Monolog\LogRecord $r): bool => 'comment_state_changed' === ($r->context['event'] ?? null),
        ));
        self::assertCount(1, $audit);
        self::assertSame('security', $audit[0]->channel);
        self::assertSame([
            'event'   => 'comment_state_changed',
            'comment' => $row['id'],
            'from'    => null,
            'to'      => 'pending',
            'actor'   => null,
        ], $audit[0]->context);
        $serialized = json_encode($logs->getRecords(), \JSON_THROW_ON_ERROR);

        foreach ([$message, 'guest@example.org', 'private-session-canary', $row['content_hash']] as $canary) {
            foreach ([$canary, base64_encode($canary), strrev($canary)] as $variant) {
                self::assertStringNotContainsString($variant, $serialized);
            }
        }
    }

    #[TestWith(['sig', 'forged', 'token_invalid'])]
    #[TestWith(['name', '', 'validation'])]
    #[TestWith(['email', "bad\r\n@example.org", 'validation'])]
    #[TestWith(['message', 'x', 'validation'])]
    #[TestWith(['parent', 42, 'validation'])]
    public function testInvalidInputChangesNoRowsAndNeverEchoesIt(string $field, mixed $value, string $code): void
    {
        $response = $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload([$field => $value]),
        ]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
        self::assertSame($code, $response->toArray(false)['code']);
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        self::assertStringNotContainsString('guest@example.org', $response->getContent(false));
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $events = array_values(array_filter(
            $logs->getRecords(),
            static fn (\Monolog\LogRecord $r): bool => 'comment_submission' === ($r->context['event'] ?? null),
        ));
        self::assertCount(1, $events);
        self::assertSame([
            'event'  => 'comment_submission',
            'result' => 'invalid',
            'reason' => $code,
        ], $events[0]->context);
    }

    #[TestWith(['👨‍👩‍👧‍👦', '👨‍👩‍👧‍👦'])]
    #[TestWith(['می‌روم', 'می‌روم'])]
    #[TestWith(["a\u{200D}b\u{200C}c\u{200B}\u{202E}\u{2066}d", 'abcd'])]
    #[TestWith(['👩🏽‍💻', '👩🏽‍💻'])]
    public function testNormalizationPreservesMeaningfulJoinersAndStripsInvisibleControls(string $input, string $expected): void
    {
        $response = $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload(['name' => $input, 'message' => $input]),
        ]);
        self::assertSame(202, $response->getStatusCode());
        $row = $this->db->fetchAssociative('SELECT author_name,message FROM post_comment');
        self::assertSame(['author_name' => $expected, 'message' => $expected], $row);
    }

    public function testParentMustBeApprovedTopLevelAndFromTheSamePostAndLanguage(): void
    {
        $root = $this->comment('Public root', CommentStatus::Approved);
        $reply = $this->comment('Public reply', CommentStatus::Approved, $root->id);
        $pending = $this->comment('Pending root');

        foreach ([$pending->id, $reply->id, 'unknown'] as $parent) {
            $response = $this->client->request('POST', '/api/comments/submissions', [
                'json' => $this->payload(['parent' => $parent]),
            ]);
            self::assertSame(422, $response->getStatusCode());
            self::assertSame([['field' => 'parent', 'code' => 'invalid']], $response->toArray(false)['violations']);
        }

        foreach (['post_id' => 'another-post', 'locale' => 'de'] as $column => $value) {
            $this->db->update('post_comment', [$column => $value], ['id' => $root->id]);
            self::assertSame(422, $this->client->request('POST', '/api/comments/submissions', [
                'json' => $this->payload(['parent' => $root->id]),
            ])->getStatusCode());
            $this->db->update('post_comment', ['post_id' => $this->post, 'locale' => 'en'], ['id' => $root->id]);
        }
        self::assertSame(202, $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload(['parent' => $root->id]),
        ])->getStatusCode());
        self::assertSame(4, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testClosedAndModuleOffNeverAdmitGuests(): void
    {
        $this->db->update('page', ['comments_open' => false], ['id' => $this->post], ['comments_open' => Types::BOOLEAN]);
        self::assertSame(403, $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()])->getStatusCode());
        $this->db->update('page', ['comments_open' => true], ['id' => $this->post], ['comments_open' => Types::BOOLEAN]);
        self::getContainer()->get(ModuleStates::class)->save('comments', false);
        self::assertSame(404, $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()])->getStatusCode());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testCustomersOnlyNeverAdmitsGuests(): void
    {
        self::getContainer()->set(CommentPolicy::class, new CommentPolicy(customersOnly: true));
        $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()]);
        self::assertSame(403, $response->getStatusCode());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testCommentClientBudgetIsIndependentAndPrecedesValidation(): void
    {
        for ($i = 0; $i < 10; ++$i) {
            self::assertSame(422, $this->client->request('POST', '/api/comments/submissions', [
                'json' => $this->payload(['name' => '']),
            ])->getStatusCode());
        }
        $limited = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()]);
        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $limited->toArray(false)['code']);
        self::assertSame('3600', $limited->getHeaders(false)['retry-after'][0]);
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $events = array_values(array_filter(
            $logs->getRecords(),
            static fn (\Monolog\LogRecord $r): bool => 'rate_limited' === ($r->context['result'] ?? null),
        ));
        self::assertCount(1, $events);
        self::assertSame([
            'event'  => 'comment_submission',
            'result' => 'rate_limited',
            'reason' => 'client',
        ], $events[0]->context);
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        $contact = $this->client->request('POST', '/api/contact', ['json' => [
            'name'    => 'Contact reader',
            'email'   => 'guest@example.org',
            'message' => 'A separate contact request.',
            'consent' => true,
            'locale'  => 'en',
        ] + self::forge(self::now() - 3, self::now() - 3)]);
        self::assertSame(202, $contact->getStatusCode());
        self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM contact_request'));
    }

    public function testASignedInStaffSessionStillProducesOnlyAGuestSubmission(): void
    {
        self::signInAs($this->client, self::staff('staff-comment-canary@example.org'));
        $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()]);
        self::assertSame(202, $response->getStatusCode());
        $row = $this->db->fetchAssociative('SELECT author_kind,account_id,author_email FROM post_comment');
        self::assertSame(['author_kind' => 'guest', 'account_id' => null, 'author_email' => 'guest@example.org'], $row);
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders());
    }

    public function testExpiredAndWrongPurposeTokensLeaveNoCommentAndRefreshKeepsTheOriginalStart(): void
    {
        foreach (['comment' => 'token_expired', 'contact' => 'token_invalid'] as $form => $code) {
            $token = self::forge(self::now() - 7201, self::now() - 7201, $form);
            $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload($token)]);
            self::assertSame(422, $response->getStatusCode());
            self::assertSame($code, $response->toArray(false)['code']);
            self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        }
        $old = self::forge(self::now() - 7201, self::now() - 7201, 'comment');
        $url = '/api/forms/token?' . http_build_query(['form' => 'comment'] + $old);
        $renewed = $this->client->request('GET', $url)->toArray();
        self::assertSame($old['ts0'], $renewed['ts0']);
        self::assertSame(202, $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload($renewed),
        ])->getStatusCode());
        self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testTheMessageLimitCountsCharactersAndAcceptsLongUnbrokenPlainText(): void
    {
        $long = str_repeat('ä', 2000);
        $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload(['message' => $long])]);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame($long, $this->db->fetchOne('SELECT message FROM post_comment'));
        $response = $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload(['message' => $long . 'x']),
        ]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'message', 'code' => 'too_long']], $response->toArray(false)['violations']);
        self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testUnpublishedPostsAndDisabledBlogAreNotSubmissionTargets(): void
    {
        $payloads = [
            $this->payload(['locale' => 'fr']),
            $this->payload(['post' => 'unknown']),
        ];

        foreach ($payloads as $payload) {
            self::assertSame(404, $this->client->request('POST', '/api/comments/submissions', ['json' => $payload])->getStatusCode());
        }
        self::getContainer()->get(ModuleStates::class)->save('blog', false);
        self::assertSame(404, $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()])->getStatusCode());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    #[TestWith([-60, 1])]
    #[TestWith([-61, 2])]
    public function testTheDuplicateWindowHasAnExactSixtySecondBoundary(int $seconds, int $rows): void
    {
        $at = new FixedClock()->now()->modify($seconds . ' seconds');
        $this->comment('A thoughtful comment.', at: $at);
        $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()]);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame($rows, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    #[TestWith(['name', 'https://name.invalid'])]
    #[TestWith(['message', 'A forbiddenword in the message.'])]
    public function testNameLinksAndConfiguredSpamWordsAreStoredAsSpam(string $field, string $value): void
    {
        $settings = new FixedAntiSpamSettings(spamWords: ['forbiddenword']);
        self::getContainer()->set(HeuristicCheck::class, new HeuristicCheck($settings));
        $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload([$field => $value])]);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame('spam', $this->db->fetchOne('SELECT status FROM post_comment'));
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testTheOptionalChallengeIsLastAndSpamStillGetsTheQuietReceipt(): void
    {
        $verifier = new RecordingChallengeVerifier(false);
        self::getContainer()->set(ChallengeCheck::class, new ChallengeCheck($verifier, new FixedAntiSpamSettings(challenge: 'all')));
        $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame('challenge', $response->toArray(false)['code']);
        self::assertSame(1, $verifier->calls);
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        $spam = $this->payload(['name' => 'https://spam.invalid']);
        self::assertSame(202, $this->client->request('POST', '/api/comments/submissions', ['json' => $spam])->getStatusCode());
        self::assertSame(1, $verifier->calls, 'A deciding heuristic ends the chain before the challenge.');
        self::assertSame('spam', $this->db->fetchOne('SELECT status FROM post_comment'));
    }

    #[TestWith(['[]', 'application/json', 400])]
    #[TestWith(['{', 'application/json', 400])]
    #[TestWith(['{}', 'text/plain', 415])]
    public function testTheGuestRouteRejectsMalformedTransportWithoutRows(string $body, string $type, int $status): void
    {
        $response = $this->client->request('POST', '/api/comments/submissions', [
            'body'    => $body,
            'headers' => ['Content-Type' => $type],
        ]);
        self::assertSame($status, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }
}
