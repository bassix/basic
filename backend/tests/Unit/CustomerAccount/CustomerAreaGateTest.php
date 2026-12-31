<?php

declare(strict_types=1);

namespace App\Tests\Unit\CustomerAccount;

use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Presentation\Security\CustomerAreaGate;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorage;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;
use Symfony\Component\Security\Core\User\InMemoryUser;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * The second lock between the two areas (plan 31, section 5, AK-31-03): a principal of one area that ever reaches a
 * path of the other is dropped before the action guard looks at it. The firewalls keep this from happening, so only a
 * test that places the foreign principal by hand can show that the lock closes, in both directions.
 */
#[Group('critical')]
final class CustomerAreaGateTest extends TestCase
{
    /** @return iterable<string, array{string, bool, bool}> path, whether the principal is a customer, whether it stays */
    public static function principals(): iterable
    {
        yield 'a customer in the customer area' => ['/api/customer/session', true, true];

        yield 'a staff member in the staff area' => ['/api/admin/pages', false, true];

        yield 'a staff member on the own-account routes of today' => ['/api/me', false, true];

        yield 'a staff member in the customer area' => ['/api/customer/session', false, false];

        yield 'a staff member in the customer area, the path spelled with an encoded letter' => ['/api/%63ustomer/session', false, false];

        yield 'a customer in the admin area' => ['/api/admin/pages', true, false];

        yield 'a customer on the own-account routes of today' => ['/api/me', true, false];

        yield 'a customer on a public route' => ['/api/site', true, false];
    }

    #[DataProvider('principals')]
    public function testAPrincipalOfTheOtherAreaIsDroppedAndLogged(string $path, bool $customer, bool $stays): void
    {
        [$gate, $tokens, $log] = $this->gate($customer ? $this->customer() : new InMemoryUser('staff@example.org', null, ['ROLE_STAFF']));

        $gate->dropForeignPrincipal($this->event($path));

        self::assertSame($stays, null !== $tokens->getToken());
        self::assertSame($stays ? [] : [['warning', 'A principal of the other area was dropped.', ['event' => 'area_mismatch', 'result' => 'refused']]], $log->records, 'The log names no account and no path.');
    }

    public function testASubRequestAndAVisitorAreLeftAlone(): void
    {
        [$gate, $tokens, $log] = $this->gate($this->customer());
        $gate->dropForeignPrincipal($this->event('/api/admin/pages', HttpKernelInterface::SUB_REQUEST));
        self::assertNotNull($tokens->getToken(), 'Only the main request decides.');

        $tokens->setToken(null);
        $gate->dropForeignPrincipal($this->event('/api/customer/session'));
        self::assertSame([], $log->records);
    }

    /** @return array{CustomerAreaGate, TokenStorage, object{records: list<array{string, string, array<mixed>}>}} */
    private function gate(UserInterface $user): array
    {
        $tokens = new TokenStorage();
        $tokens->setToken(new UsernamePasswordToken($user, 'any', $user->getRoles()));
        $log = new class() extends AbstractLogger {
            /** @var list<array{string, string, array<mixed>}> */
            public array $records = [];

            /** @param array<mixed> $context */
            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->records[] = [(string) $level, (string) $message, $context];
            }
        };

        return [new CustomerAreaGate($tokens, $log), $tokens, $log];
    }

    private function event(string $path, int $type = HttpKernelInterface::MAIN_REQUEST): RequestEvent
    {
        return new RequestEvent(self::createStub(HttpKernelInterface::class), Request::create($path), $type);
    }

    private function customer(): CustomerUser
    {
        return CustomerUser::of(new CustomerAccount('0193f5f0-0000-7000-8000-00000000acc0', new PersonId('0193f5f0-0000-7000-8000-00000000be50'), new CustomerId('0193f5f0-0000-7000-8000-00000000c057'), 1, true, 'Carla Customer'));
    }
}
