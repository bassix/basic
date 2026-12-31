<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Mail\Application\MailAdmission;
use App\Core\Mail\Application\MailContentRenderer;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailRouting;
use App\Core\Site\Application\SiteRepository;
use App\Tests\Support\CommentApiFixture;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('critical')]
#[Group('content-v4')]
final class CommentNotificationTest extends ApiTestCase
{
    use CommentApiFixture;

    public function testPendingOnlyNotifiesModeratorsAndBudgetNeverCostsTheComment(): void
    {
        $this->routing(['moderation@example.invalid']);
        $settings = self::getContainer()->get(SiteRepository::class)->settings();
        self::assertNotNull($settings);
        $settings->changeMailBudget(1);
        self::getContainer()->get(SiteRepository::class)->saveSettings($settings);
        $message = '<script>mail-canary</script>' . str_repeat('🙂', 600);
        $response = $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload(['message' => $message]),
        ]);
        self::assertSame(202, $response->getStatusCode(), $response->getContent(false));
        $row = $this->db->fetchAssociative('SELECT address,payload FROM mail_intent');
        self::assertIsArray($row);
        self::assertSame('moderation@example.invalid', $row['address']);
        $payload = json_decode((string) $row['payload'], true, 16, \JSON_THROW_ON_ERROR);
        $request = NotificationRequest::fromArray($payload['request']);
        self::assertSame('comment-notification', $request->occasion);
        self::assertSame('en', $request->locale);
        self::assertNull($request->replyTo);
        self::assertSame(mb_substr($message, 0, 500), $request->fields['message']);
        self::assertArrayNotHasKey('email', $request->fields);
        $rendered = self::getContainer()->get(MailContentRenderer::class)->render($request);
        self::assertStringContainsString('&lt;script&gt;mail-canary&lt;/script&gt;', $rendered['html']);
        self::assertStringNotContainsString('<script>', $rendered['html']);
        self::assertStringContainsString('/admin/comments/' . $request->recordId, $rendered['html']);

        foreach ([$message, 'See https://one.invalid https://two.invalid https://three.invalid', 'A second pending comment'] as $text) {
            self::assertSame(202, $this->client->request('POST', '/api/comments/submissions', [
                'json' => $this->payload(['message' => $text]),
            ])->getStatusCode());
        }
        self::assertSame(3, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        $channels = $row['payload'] . implode('', $rendered);

        foreach (['guest@example.org', 'private-account-canary'] as $canary) {
            foreach ([$canary, base64_encode($canary), strrev($canary)] as $variant) {
                self::assertStringNotContainsString($variant, $channels);
            }
        }
    }

    public function testFallbackUsesDefaultLanguageAndTheNotificationSwitchKeepsNewComments(): void
    {
        $this->routing([]);
        $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()]);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame(['contact@example.invalid'], $this->db->fetchFirstColumn('SELECT address FROM mail_intent'));
        $site = self::getContainer()->get(SiteRepository::class);
        $settings = $site->settings();
        self::assertNotNull($settings);
        $settings->changeComments(true, false, false);
        $site->saveSettings($settings);
        self::assertSame(202, $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload(['message' => 'Stored without notification.']),
        ])->getStatusCode());
        self::assertSame(2, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testAnotherProducerTakesTheLastSlotBeforeTheCommentAdmission(): void
    {
        $this->routing(['moderation@example.invalid']);
        $container = self::getContainer();
        $site = $container->get(SiteRepository::class);
        $settings = $site->settings();
        self::assertNotNull($settings);
        $settings->changeContactBudgets($settings->budgetIntakePerHour, 1);
        $site->saveSettings($settings);
        $notice = new NotificationRequest(
            'password-reset-notice',
            'other-producer',
            'user',
            'account@example.invalid',
            'en',
            new BrandingSnapshot('Example', 'en', ['en']),
        );
        $competitor = static function () use ($container, $notice): void {
            $admission = $container->get(MailAdmission::class);
            $admission->within(static function () use ($admission, $notice, $container): void {
                $probe = $container->get('app.limiter_lock_factory')->createLock(QueueBacklog::ADMISSION_LOCK);
                self::assertFalse($probe->acquire(), 'A competing producer cannot enter during queue admission.');
                self::assertTrue($admission->fits([$notice]));
                $admission->dispatch([$notice]);
            });
        };
        $committed = function (): void {
            self::assertFalse($this->db->isTransactionActive(), 'The fence must cover the outer commit.');
            self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        };
        $store = new class($competitor, $committed) extends InMemoryStore {
            private bool $preempted = false;
            public int $completed = 0;

            public function __construct(private readonly \Closure $competitor, private readonly \Closure $committed)
            {
            }

            public function save(Key $key): void
            {
                if (QueueBacklog::ADMISSION_LOCK === (string) $key && !$this->preempted) {
                    // Finish the other producer just before this producer obtains the same fence.
                    $this->preempted = true;
                    ($this->competitor)();
                }
                parent::save($key);
            }

            public function delete(Key $key): void
            {
                if (QueueBacklog::ADMISSION_LOCK === (string) $key) {
                    ($this->committed)();
                    ++$this->completed;
                }
                parent::delete($key);
            }
        };
        $locks = new LockFactory($store);
        $container->set('app.limiter_lock_factory', $locks);
        $response = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()]);

        self::assertSame(202, $response->getStatusCode(), $response->getContent(false));
        self::assertSame(2, $store->completed, 'Both producers used and released the shared fence.');
        self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        self::assertSame(['password-reset-notice'], $this->db->fetchFirstColumn('SELECT occasion FROM mail_intent'));
        self::assertSame(1, $container->get(QueueBacklog::class)->queued());
        $probe = $locks->createLock(QueueBacklog::ADMISSION_LOCK);
        self::assertTrue($probe->acquire());
        $probe->release();
    }

    /** @param list<string> $moderators */
    private function routing(array $moderators): void
    {
        $reader = self::createStub(MailRoutingReader::class);
        $reader->method('__invoke')->willReturn(new OperatorMailRouting(
            ['contact@example.invalid'],
            [],
            $moderators,
            'sender@example.invalid',
            'bounce@example.invalid',
            'reply@example.invalid',
        ));
        self::getContainer()->set(MailRoutingReader::class, $reader);
    }
}
