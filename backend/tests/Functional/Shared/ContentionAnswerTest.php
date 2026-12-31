<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Media\Application\MediaDelivery;
use App\Core\Newsletter\Application\ConsentRecords;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Infrastructure\Http\ContentionListener;
use App\Tests\Support\AwayDatabase;
use App\Tests\Support\BusyConsentRecords;
use App\Tests\Support\FailingModuleStates;
use App\Tests\Support\NewsletterSignups;
use App\Tests\Support\ProbeKernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver\Exception as DriverFailure;
use Doctrine\DBAL\Exception\DeadlockException;
use Doctrine\DBAL\Exception\DriverException;
use Doctrine\DBAL\Exception\SyntaxErrorException;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * A write that the database ended for another writer, and that nobody answered, asks the visitor to come back (#3100).
 * The failure goes through the real kernel: route, use case, transaction and listeners.
 */
#[Group('critical')]
final class ContentionAnswerTest extends ApiTestCase
{
    use NewsletterSignups;

    private const string CANARY = 'canary-sql INSERT INTO newsletter_consent hunter2';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{\Closure(): \Throwable}> */
    public static function contentions(): iterable
    {
        yield 'the deadlock itself' => [self::deadlock(...)];

        // What MariaDB leaves when the deadlock struck in an inner level: only the failed rollback of that level.
        yield 'the lost savepoint that covers it' => [static fn (): \Throwable => new DriverException(self::driver('SQLSTATE[42000]: Syntax error or access violation: 1305 SAVEPOINT DOCTRINE_2 does not exist ' . self::CANARY, 1305, '42000'), null)];
    }

    /** @param \Closure(): \Throwable $failure */
    #[DataProvider('contentions')]
    public function testASignUpThatLosesADeadlockAnswersBusyAndStoresNothing(\Closure $failure): void
    {
        $response = $this->signup($this->busy($failure()), $this->signupPayload('busy-3100@example.invalid'));

        self::assertSame(503, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
        self::assertSame('1', $response->getHeaders(false)['retry-after'][0] ?? null);
        self::assertSame(
            ['type' => 'about:blank', 'title' => 'Service Unavailable', 'status' => 503, 'detail' => 'An internal error occurred. Please try again later.', 'code' => 'store_unavailable'],
            $response->toArray(false),
        );
        $this->assertNoTextOfTheDatabase($response->getContent(false), $response->getHeaders(false));
        self::assertSame([[], 0], [$this->subscribers(), $this->mails()], 'The transaction of the sign-up was rolled back whole.');
    }

    public function testAPageOutsideApiAnswers503WithRetryAfterAndKeepsTheSubscriber(): void
    {
        $client = $this->busy(self::deadlock());
        $container = self::getContainer();
        $id = '019a0000-0000-7000-8000-000000003100';
        $container->get(Subscribers::class)->save(new Subscriber($id, 'page-3100@example.invalid', 'en', 'v1', new \DateTimeImmutable()));
        $token = $container->get(NewsletterTokens::class)->unsubscribeToken($id);

        $response = $client->request('POST', '/newsletter/unsubscribe/' . $token, [
            'headers' => ['Content-Type' => 'application/x-www-form-urlencoded', 'Accept' => 'text/html'],
            'extra'   => ['parameters' => ['List-Unsubscribe' => 'One-Click']],
        ]);

        self::assertSame(503, $response->getStatusCode());
        self::assertStringStartsWith('text/html', $response->getHeaders(false)['content-type'][0]);
        self::assertSame('1', $response->getHeaders(false)['retry-after'][0] ?? null);
        $this->assertNoTextOfTheDatabase($response->getContent(false), $response->getHeaders(false));
        self::assertSame('pending', $this->subscribers()[0]['status']);
    }

    /** The storage paths of media answer every error themselves, without a body. */
    public function testAReleasedFileThatCannotBeLookedUpForAnotherWriterKeepsRetryAfter(): void
    {
        $client = $this->signupClient(false);
        $delivery = self::createStub(MediaDelivery::class);
        $delivery->method('preview')->willThrowException(self::deadlock());
        self::getContainer()->set(MediaDelivery::class, $delivery);

        $response = $client->request('GET', '/media/019a0000-0000-7000-8000-000000003100/v1-' . str_repeat('a', 64) . '/320.webp');

        self::assertSame(503, $response->getStatusCode());
        self::assertSame('1', $response->getHeaders(false)['retry-after'][0] ?? null);
        self::assertSame('', $response->getContent(false));
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
    }

    public function testTheLogHoldsTheFailureItselfAsBefore(): void
    {
        $this->signup($this->busy(self::deadlock()), $this->signupPayload('log-3100@example.invalid'));

        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $uncaught = [];

        foreach ($handler->getRecords() as $record) {
            self::assertStringNotContainsString('canary', $record->message);

            if (str_starts_with($record->message, 'Uncaught PHP Exception')) {
                $uncaught[] = [$record->level->getName(), explode(':', $record->message)[0]];
            }
        }
        self::assertSame([['CRITICAL', 'Uncaught PHP Exception ' . DeadlockException::class]], $uncaught);
    }

    /** @return iterable<string, array{\Closure(): \Throwable, int, string|null}> */
    public static function otherFailures(): iterable
    {
        yield 'a refusal a place already gave for a deadlock' => [static fn (): \Throwable => new Rejected(Rejection::VersionConflict, previous: self::deadlock()), 409, 'version_conflict'];

        yield 'a refusal without a time to wait' => [static fn (): \Throwable => new Rejected(Rejection::StoreUnavailable), 503, 'store_unavailable'];

        yield 'another failure of the database' => [static fn (): \Throwable => new SyntaxErrorException(self::driver('You have an error in your SQL syntax ' . self::CANARY, 1064, '42000'), null), 500, null];
    }

    /** @param \Closure(): \Throwable $failure */
    #[DataProvider('otherFailures')]
    public function testEveryOtherFailureAnswersAsBefore(\Closure $failure, int $status, ?string $code): void
    {
        $response = $this->signup($this->busy($failure()), $this->signupPayload('other-3100@example.invalid'));

        self::assertSame($status, $response->getStatusCode());
        self::assertSame($code, $response->toArray(false)['code'] ?? null);
        self::assertArrayNotHasKey('retry-after', $response->getHeaders(false));
        $this->assertNoTextOfTheDatabase($response->getContent(false), $response->getHeaders(false));
    }

    /** The gate of the modules asks the database before every request, so nothing of the route is reached without it. */
    public function testAModuleThatCannotBeCheckedKeepsTheGateClosedAndAsksToComeBack(): void
    {
        $client = $this->signupClient(false);
        AwayDatabase::from(self::getContainer()->get(Connection::class));

        // An empty body: a request that passed the gate would be refused for its content.
        $response = $client->request('POST', '/api/contact', ['json' => []]);

        self::assertSame(503, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
        self::assertSame('5', $response->getHeaders(false)['retry-after'][0] ?? null);
        self::assertSame('store_unavailable', $response->toArray(false)['code'] ?? null);
        self::assertStringNotContainsString('SQLSTATE', $response->getContent(false));
    }

    public function testAGateThatFailsForAnotherReasonStaysAFaultOfTheServer(): void
    {
        $client = $this->signupClient(false);
        $failure = new SyntaxErrorException(self::driver('You have an error in your SQL syntax ' . self::CANARY, 1064, '42000'), null);
        self::getContainer()->set(ModuleStates::class, new FailingModuleStates($failure));

        $response = $client->request('POST', '/api/contact', ['json' => []]);

        self::assertSame(500, $response->getStatusCode());
        self::assertArrayNotHasKey('retry-after', $response->getHeaders(false));
        $this->assertNoTextOfTheDatabase($response->getContent(false), $response->getHeaders(false));
    }

    public function testAFailureInsideASubRequestIsLeftToTheRequestAroundIt(): void
    {
        $failure = self::deadlock();
        $event = new ExceptionEvent(self::bootKernel(), Request::create('/api/newsletter/subscribe'), HttpKernelInterface::SUB_REQUEST, $failure);

        (new ContentionListener())($event);

        self::assertSame($failure, $event->getThrowable());
    }

    /**
     * @param array<mixed> $options
     */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        // Without debug, as production answers: the error page of a debug kernel prints every message.
        return new ProbeKernel('test', false);
    }

    private function busy(\Throwable $failure): Client
    {
        $client = $this->signupClient();
        self::getContainer()->set(ConsentRecords::class, new BusyConsentRecords($failure));

        return $client;
    }

    /** @param array<string, list<string>> $headers */
    private function assertNoTextOfTheDatabase(string $body, array $headers): void
    {
        $answer = $body . json_encode($headers, \JSON_THROW_ON_ERROR);

        foreach (['canary', 'hunter2', 'SAVEPOINT', 'SQLSTATE', 'Deadlock', 'Doctrine'] as $leak) {
            self::assertStringNotContainsStringIgnoringCase($leak, $answer);
        }
    }

    private static function deadlock(): DeadlockException
    {
        return new DeadlockException(self::driver('Deadlock found when trying to get lock ' . self::CANARY, 1213, '40001'), null);
    }

    private static function driver(string $message, int $code, string $state): DriverFailure
    {
        return new class($message, $code, $state) extends \Exception implements DriverFailure {
            public function __construct(string $message, int $code, private readonly string $state)
            {
                parent::__construct($message, $code);
            }

            public function getSQLState(): string
            {
                return $this->state;
            }
        };
    }
}
