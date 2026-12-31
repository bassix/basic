<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Metadata\Get;
use App\Core\Identity\Application\AccountExportBudget;
use App\Core\Identity\Application\CloseOwnAccount;
use App\Core\Identity\Application\ExportOwnAccount;
use App\Core\Identity\Application\FindAccount;
use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\LiveOwnAccount;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Presentation\Api\OwnDataState;
use App\Core\Identity\Presentation\Security\StaffRememberMe;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Mail\Application\MailHistory;
use App\Core\Shared\Application\Clock;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

#[Group('critical')]
final class AccountExportStreamTest extends KernelTestCase
{
    use StaffAccounts;

    /** @return iterable<string, array{?string}> */
    public static function streams(): iterable
    {
        yield 'completed' => [null];

        yield 'device read fails' => ['devices'];

        yield 'mail iterator fails after a row' => ['messages'];

        yield 'recovery iterator fails after a row' => ['recovery'];
    }

    #[DataProvider('streams')]
    public function testTheAuditFollowsStreamConsumptionAndRecordsIteratorFailure(?string $failure): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $id = self::staff('stream-export@example.org', profiles: [Profile::Customer]);
        $account = $container->get(FindAccount::class)($id) ?? throw new \LogicException();
        $container->get(TokenStorageInterface::class)->setToken(new UsernamePasswordToken(StaffUser::of($account), 'staff'));
        $mails = self::createStub(MailHistory::class);
        $mails->method('sentToAccount')->willReturn($this->messages('messages' === $failure));
        $mails->method('sentWithoutOwnerForRecords')->willReturn($this->messages('recovery' === $failure));

        if ('devices' === $failure) {
            $devices = self::createStub(SignedInDevices::class);
            $devices->method('countFor')->willThrowException(new \RuntimeException('stream failed'));
        } else {
            $devices = $container->get(SignedInDevices::class);
        }
        $export = new ExportOwnAccount(
            $container->get(LiveOwnAccount::class),
            $container->get(AccountExportBudget::class),
            $devices,
            $container->get(Invitations::class),
            $mails,
            $container->get(Clock::class),
            $container->get(LockFactory::class),
            $container->get('monolog.logger.security'),
            $container->get(PasswordResetRequests::class),
            $container->get(\App\Core\Identity\Application\AccountComments::class),
            $container->get(\App\Core\Identity\Application\AccountRecordSet::class),
        );
        $state = new OwnDataState(
            $export,
            $container->get(CloseOwnAccount::class),
            $container->get(TokenStorageInterface::class),
            $container->get(AuthorizationCheckerInterface::class),
            $container->get(StaffRememberMe::class),
        );
        $handler = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $response = $state->provide(new Get(), context: ['request' => new Request()]);
        self::assertSame([], $this->audits($handler), 'Preparing a lazy export is not a completed export.');
        $caught = null;
        ob_start();

        try {
            $response->sendContent();
        } catch (\RuntimeException $error) {
            $caught = $error;
        } finally {
            $body = ob_get_clean();
        }

        if (null === $failure) {
            self::assertNull($caught);
            self::assertIsString($body);
            $data = json_decode($body, true, flags: JSON_THROW_ON_ERROR);
            self::assertIsArray($data);
            self::assertSame('stream-export@example.org', $data['email']);
            self::assertCount(2, $data['messages']);
        } else {
            self::assertInstanceOf(\RuntimeException::class, $caught);
            self::assertSame('stream failed', $caught->getMessage());

            if ('devices' !== $failure) {
                self::assertIsString($body);
                self::assertStringContainsString('password-changed', $body);
            }
        }
        $audits = $this->audits($handler);
        self::assertCount(1, $audits);
        self::assertSame([
            'event'   => 'account_exported',
            'result'  => null === $failure ? 'success' : 'failure',
            'userId'  => $id,
            'actorId' => $id,
        ], $audits[0]->context);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    /** @return iterable<array{kind: string, sentAt: string, createdAt: string, recordId: string}> */
    private function messages(bool $fail): iterable
    {
        yield ['kind' => 'password-changed', 'sentAt' => '2031-03-01T10:00:00+00:00', 'createdAt' => '2031-03-01T10:00:00+00:00', 'recordId' => 'mail'];

        if ($fail) {
            throw new \RuntimeException('stream failed');
        }
    }

    /** @return list<LogRecord> */
    private function audits(TestHandler $handler): array
    {
        return array_values(array_filter(
            $handler->getRecords(),
            static fn (LogRecord $record): bool => 'account_exported' === ($record->context['event'] ?? null),
        ));
    }

}
