<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Domain\Subscriber;
use App\Tests\Support\NewsletterSignups;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/**
 * Unsubscribing without login (R-30-15, RFC 8058, AK-30-06): the one-click `POST` works without a session, cookie or
 * confirmation click through the signed per-subscriber link; a `GET` shows a page and changes nothing; an unknown, a
 * forged and a swapped token answer exactly like a valid one.
 */
#[Group('critical')]
final class NewsletterUnsubscribeTest extends ApiTestCase
{
    use NewsletterSignups;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{string}> */
    public static function offers(): iterable
    {
        foreach (['offered', 'module off', 'held', 'no public list'] as $state) {
            yield $state => [$state];
        }
    }

    #[DataProvider('offers')]
    public function testTheOneClickPostUnsubscribesWithoutCookiesAndAGetChangesNothing(string $state): void
    {
        $client = $this->signupClient();
        [$ada, $bob] = [$this->confirmed($client, 'ada@example.org', '198.51.100.1'), $this->confirmed($client, 'bob@example.org', '198.51.100.2')];

        if ('module off' === $state) {
            self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class)->save('newsletter', false);
        } elseif ('held' === $state) {
            self::getContainer()->get(\App\Core\Mail\Application\BulkMailHolds::class)->hold(new \DateTimeImmutable());
        } elseif ('no public list' === $state) {
            $lists = self::getContainer()->get(\App\Core\Newsletter\Application\NewsletterLists::class);
            $list = $lists->byKey('signup') ?? throw new \LogicException('Seeded list missing.');
            $list->change('signup', ['en' => 'Private'], false);
            $lists->save($list);
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $subscriber = $em->find(Subscriber::class, $ada);
        self::assertInstanceOf(Subscriber::class, $subscriber);
        $subscriber->changeName('Unsubscribe Canary 1705');
        $em->flush();
        $url = self::getContainer()->get(NewsletterTokens::class)->unsubscribeUrl($ada);
        $path = (string) parse_url($url, \PHP_URL_PATH);
        self::assertMatchesRegularExpression('~^/newsletter/unsubscribe/[0-9a-f]{32}\.[0-9a-f]{32}$~', $path);

        // The scanner or the person following the link only GETs: a redirect to the page, nothing changed, nothing remembered.
        $client->getKernelBrowser()->followRedirects(false);
        $response = $client->request('GET', $path);
        self::assertSame([303, '/en' . $path], [$response->getStatusCode(), $response->getHeaders(false)['location'][0] ?? null]);
        self::assertSame('', $response->getContent(false));
        $headers = $response->getHeaders(false);
        unset($headers['location']);
        $token = basename($path);
        self::assertStringNotContainsString($token, json_encode($headers, \JSON_THROW_ON_ERROR));
        self::assertSame(['no-referrer', 'noindex'], [$response->getHeaders(false)['referrer-policy'][0] ?? null, $response->getHeaders(false)['x-robots-tag'][0] ?? null]);
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0] ?? '');
        self::assertSame(['confirmed', 'confirmed'], array_column($this->subscribers(), 'status'));

        // A POST without the marker of RFC 8058 changes nothing either.
        self::assertSame(400, $this->post($client, $path, ['other' => 'x'])->getStatusCode());
        self::assertSame(['confirmed', 'confirmed'], array_column($this->subscribers(), 'status'));

        // The mail provider posts the marker without a session, a cookie, an Origin or a form token.
        $response = $this->post($client, $path, ['List-Unsubscribe' => 'One-Click']);
        self::assertSame(200, $response->getStatusCode());
        self::assertSame([], $response->headers->getCookies(), 'No cookie is set.');
        self::assertSame(['unsubscribed', 'confirmed'], array_column($this->subscribers(), 'status'), 'Only the owner of the token left.');
        self::assertSame('Unsubscribe Canary 1705', self::db()->fetchOne('SELECT name FROM newsletter_subscriber WHERE id = ?', [$ada]));
        self::assertSame(['requested', 'confirmed', 'withdrawn'], $this->events($ada));
        self::assertNotNull(self::db()->fetchOne('SELECT unsubscribed_at FROM newsletter_subscriber WHERE id = ?', [$ada]));
        self::assertNull(self::db()->fetchOne('SELECT unsubscribed_at FROM newsletter_subscriber WHERE id = ?', [$bob]));
        self::assertSame(['requested', 'confirmed'], $this->events($bob));

        // Idempotent: the second click is the same answer and appends nothing.
        $again = $this->post($client, $path, ['List-Unsubscribe' => 'One-Click']);
        self::assertSame([200, $response->getContent()], [$again->getStatusCode(), $again->getContent()]);
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent WHERE subscriber_id = ?', [$ada]));
    }

    public function testAnUnknownAForgedAndASwappedTokenAnswerLikeAValidOne(): void
    {
        $client = $this->signupClient();
        $ada = $this->confirmed($client, 'ada@example.org', '198.51.100.1');
        $tokens = self::getContainer()->get(NewsletterTokens::class);
        $valid = $tokens->unsubscribeToken($ada);
        [$id, $signature] = explode('.', $valid);
        $unknown = $tokens->unsubscribeToken('01900000-0000-7000-8000-0000000000ff');
        $swapped = $id . '.' . substr($unknown, -32);
        $answers = [];

        foreach (['unknown' => $unknown, 'swapped' => $swapped, 'forged' => $id . '.' . str_repeat('0', 32), 'no token' => 'nonsense', 'valid' => $valid] as $case => $token) {
            $response = $this->post($client, '/newsletter/unsubscribe/' . $token, ['List-Unsubscribe' => 'One-Click']);
            $answers[$case] = [$response->getStatusCode(), $response->getContent()];

            if ('valid' !== $case) {
                self::assertSame('confirmed', $this->subscribers()[0]['status'], $case . ' unsubscribes nobody.');
            }
        }

        self::assertSame(array_fill_keys(array_keys($answers), $answers['valid']), $answers);
        self::assertSame('unsubscribed', $this->subscribers()[0]['status']);
        self::assertSame(32, \strlen($signature));
    }

    /**
     * A form post as the mail provider sends it: no session, cookie, Origin or token. The kernel browser fills the parsed form like PHP does.
     *
     * @param array<string, string> $fields
     */
    private function post(\ApiPlatform\Symfony\Bundle\Test\Client $client, string $path, array $fields): \Symfony\Component\HttpFoundation\Response
    {
        $browser = $client->getKernelBrowser();
        $browser->request('POST', $path, $fields);

        return $browser->getResponse();
    }

    /** @return list<string> */
    private function events(string $subscriberId): array
    {
        return self::db()->fetchFirstColumn("SELECT event FROM newsletter_consent WHERE subscriber_id = ? ORDER BY CASE event WHEN 'requested' THEN 1 WHEN 'confirmed' THEN 2 ELSE 3 END", [$subscriberId]);
    }

    private function confirmed(\ApiPlatform\Symfony\Bundle\Test\Client $client, string $address, string $ip): string
    {
        $this->signup($client, $this->signupPayload($address), $ip);
        $client->request('POST', '/api/newsletter/confirm', ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => $this->confirmationToken($address)]]);
        self::assertResponseStatusCodeSame(204);

        return (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE email = ?', [$address]);
    }
}
