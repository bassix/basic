<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailResendDispatcher;
use App\Core\Mail\Application\MailResendSource;
use App\Core\Mail\Application\MailSourceVersionConflict;
use App\Core\Mail\Application\ResendMail;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('critical')]
final class ResendMailTest extends TestCase
{
    #[DataProvider('versions')]
    public function testValidResendKeepsItsRequestAndChangedVersionsCannotDispatch(int $expected, bool $allowed): void
    {
        $original = MailIntent::queue('contact-reply', '019a1000-0000-7000-8000-000000000001', 'visitor', 'visitor@example.invalid', [], new \DateTimeImmutable());
        $request = new NotificationRequest('contact-reply', $original->recordId, 'visitor', $original->address, 'en', new BrandingSnapshot('Demo', 'en', ['en']), ['message' => 'Synthetic current reply']);
        $locks = new LockFactory(new InMemoryStore());
        $intents = self::createStub(MailIntents::class);
        $intents->method('get')->willReturn($original);
        $source = $this->createMock(MailResendSource::class);
        $source->expects(self::once())->method('sourceVersion')->willReturnCallback(static function () use ($locks): int {
            $contender = $locks->createLock(QueueBacklog::ADMISSION_LOCK);
            self::assertFalse($contender->acquire(), 'Revalidation already holds the deletion/admission lock.');

            return 7;
        });
        $source->expects($allowed ? self::once() : self::never())->method('requestFor')->willReturn($request);
        $dispatch = $this->createMock(MailResendDispatcher::class);
        $dispatch->expects($allowed ? self::once() : self::never())->method('dispatchResend')->with($request, $original)->willReturn('new-intent');
        $transaction = $this->createMock(Transaction::class);
        $transaction->expects(self::once())->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $resend = new ResendMail($intents, $source, $dispatch, $transaction, $locks);

        try {
            self::assertSame('new-intent', $resend->send($original->id, $expected));
            self::assertTrue($allowed);
        } catch (MailSourceVersionConflict) {
            self::assertFalse($allowed);
        }
        $after = $locks->createLock(QueueBacklog::ADMISSION_LOCK);
        self::assertTrue($after->acquire(), 'Both success and refusal release the admission lock.');
        $after->release();
    }

    /** @return iterable<string, array{int,bool}> */
    public static function versions(): iterable
    {
        yield 'valid current source' => [7, true];

        yield 'changed source refuses before dispatch' => [8, false];
    }
}
