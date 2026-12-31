<?php

declare(strict_types=1);

namespace App\Tests\Unit\CustomerAccount;

use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Presentation\Security\CustomerPrincipalActions;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\Account;
use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Application\PrincipalActions;
use App\Core\Identity\Application\ProfilesAllowed;
use App\Core\Identity\Presentation\Security\ActionGuard;
use App\Core\Identity\Presentation\Security\ActionMatrix;
use App\Core\Identity\Presentation\Security\ActionVoter;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Module\ModuleRegistry;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;
use Symfony\Component\Security\Core\Authentication\AuthenticationTrustResolver;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorage;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;
use Symfony\Component\Security\Core\Authorization\AccessDecisionManager;
use Symfony\Component\Security\Core\Authorization\AuthorizationChecker;
use Symfony\Component\Security\Core\Authorization\Voter\AuthenticatedVoter;
use Symfony\Component\Security\Core\Authorization\Voter\VoterInterface;
use Symfony\Component\Security\Core\User\InMemoryUser;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * What a customer account may do (plan 31, R-31-12 to R-31-14): exactly the declared actions while the account is
 * usable and the module is on, never a staff action; and the permission dump of the customer area.
 *
 * @phpstan-import-type Row from ActionMatrix
 */
#[Group('critical')]
final class CustomerActionsTest extends TestCase
{
    private const array STAFF_ONLY = ['admin.access', 'me.read', 'me.update', 'me.password', 'users.read', 'customers.read', 'customers.delete', 'modules.write', 'settings.identity.read', 'blog.read'];

    public function testAnActiveAccountHoldsExactlyTheDeclaredActionsWhileTheModuleIsOn(): void
    {
        $voter = $this->voter(on: true);
        $customer = $this->customer();
        self::assertSame(['account.access', 'account.update', 'account.password', 'account.email', 'account.export', 'account.close'], AccountActions::ALL);

        foreach (AccountActions::ALL as $action) {
            self::assertSame(VoterInterface::ACCESS_GRANTED, $voter->vote($this->token($customer), null, [$action]), $action);
        }

        foreach ([...self::STAFF_ONLY, 'account.unknown', 'customeraccount.read'] as $action) {
            self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote($this->token($customer), null, [$action]), $action);
        }
        self::assertSame([], $customer->getRoles(), 'No role, so no profile of the catalog.');
    }

    public function testNothingIsHeldWhileTheModuleIsOffOrTheAccountCannotBeUsed(): void
    {
        foreach ([[$this->voter(on: false), $this->customer()], [$this->voter(on: true), $this->customer(active: false)]] as [$voter, $customer]) {
            foreach ([...AccountActions::ALL, ...self::STAFF_ONLY] as $action) {
                self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote($this->token($customer), null, [$action]), $action);
            }
        }
    }

    public function testAStaffAccountAndAnUnknownPrincipalAreNotAnsweredByTheCustomerSource(): void
    {
        $staff = StaffUser::of(new Account('0190', 'staff@example.org', 'Staff', 'en', ['ROLE_CONTACT'], ['contact.read'], 1, true));
        $source = new CustomerPrincipalActions($this->gate(true));
        self::assertNull($source->actionsOf($staff));
        self::assertNull($source->actionsOf(new InMemoryUser('somebody', null)));
        self::assertSame('customer account', $source->principal());
        $voter = $this->voter(on: true);
        self::assertSame(VoterInterface::ACCESS_GRANTED, $voter->vote($this->token($staff), null, ['contact.read']), 'Staff still answer from the catalog.');
        self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote($this->token($staff), null, ['account.close']));
        self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote($this->token(new InMemoryUser('somebody', null, ['ROLE_ADMIN'])), null, ['account.access']));
    }

    public function testASourceCannotGrantWhatItDoesNotDeclare(): void
    {
        $greedy = new class() implements PrincipalActions {
            public function principal(): string
            {
                return 'greedy';
            }

            public function declared(): array
            {
                return ['account.access'];
            }

            public function actionsOf(UserInterface $principal): array
            {
                return ['account.access', 'admin.access', 'users.read'];
            }
        };
        $voter = new ActionVoter(new CorePermissionCatalog(), [$greedy]);
        $token = $this->token(new InMemoryUser('somebody', null));
        self::assertSame(VoterInterface::ACCESS_GRANTED, $voter->vote($token, null, ['account.access']));
        self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote($token, null, ['admin.access']));
        self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote($token, null, ['users.read']));
    }

    public function testTheDumpListsTheCustomerAreaApartWithItsPrincipal(): void
    {
        $matrix = $this->matrix([
            'session' => new Route('/api/customer/session.{_format}', methods: ['GET']),
            'login'   => new Route('/api/customer/login', methods: ['POST']),
            'me'      => new Route('/api/customer/me', [ActionMatrix::ACTION => 'account.access'], methods: ['GET']),
            'change'  => new Route('/api/customer/me', [ActionMatrix::ACTION => 'account.update', ActionMatrix::FRESH => false], methods: ['PATCH']),
            'admin'   => new Route('/api/admin/customers', [ActionMatrix::ACTION => 'customers.read'], methods: ['GET']),
        ]);
        self::assertSame([], $matrix['problems']);
        self::assertSame(['/api/admin/customers'], array_column($matrix['rows'], 'path'), 'The staff matrix holds no customer route.');
        self::assertSame([
            ['method' => 'POST', 'path' => '/api/customer/login', 'action' => '', 'profiles' => ['firewall'], 'fresh' => null],
            ['method' => 'GET', 'path' => '/api/customer/me', 'action' => 'account.access', 'profiles' => ['customer account'], 'fresh' => null],
            ['method' => 'PATCH', 'path' => '/api/customer/me', 'action' => 'account.update', 'profiles' => ['customer account'], 'fresh' => false],
            ['method' => 'GET', 'path' => '/api/customer/session', 'action' => '', 'profiles' => ['discovery'], 'fresh' => null],
        ], $matrix['customer']);
        $markdown = ActionMatrix::markdown($matrix['rows'], $matrix['customer']);
        self::assertStringContainsString("## Customer area\n", $markdown);
        self::assertStringContainsString('| POST | `/api/customer/login` | none | firewall | n/a |', $markdown);
        self::assertStringContainsString('| PATCH | `/api/customer/me` | `account.update` | customer account | no |', $markdown);
        self::assertStringNotContainsString('Customer area', ActionMatrix::markdown($matrix['rows']), 'Without customer routes the document is the one of today.');
    }

    public function testACustomerRouteOutsideTheOpenRowsNeedsOneActionACustomerHolds(): void
    {
        $problems = $this->matrix([
            'no_action'   => new Route('/api/customer/orders', methods: ['GET']),
            'staff'       => new Route('/api/customer/users', [ActionMatrix::ACTION => 'users.read'], methods: ['GET']),
            'two'         => new Route('/api/customer/two', [ActionMatrix::ACTION => ['account.access', 'account.update']], methods: ['GET']),
            'no_fresh'    => new Route('/api/customer/write', [ActionMatrix::ACTION => 'account.update'], methods: ['POST']),
            'open_action' => new Route('/api/customer/login', [ActionMatrix::ACTION => 'account.access', ActionMatrix::FRESH => false], methods: ['POST']),
            'any_method'  => new Route('/api/customer/any', [ActionMatrix::ACTION => 'account.access']),
            'get_login'   => new Route('/api/customer/login', methods: ['GET']),
        ])['problems'];
        self::assertSame([
            'Route "no_action" (GET /api/customer/orders) must declare exactly one action as a string in "_action": it is none of the anonymous, discovery or firewall-handled rows.',
            'Route "staff" (GET /api/customer/users) declares "users.read", which no customer account holds.',
            'Route "two" (GET /api/customer/two) must declare exactly one action as a string in "_action": it is none of the anonymous, discovery or firewall-handled rows.',
            'Route "no_fresh" (POST /api/customer/write) needs an explicit _fresh_password route default.',
            'Route "open_action" (POST /api/customer/login) is a row without an action (firewall) and must not declare one.',
            'Route "any_method" (/api/customer/any) must name its methods: every row of the customer area is one method and path.',
            'Route "get_login" (GET /api/customer/login) must declare exactly one action as a string in "_action": it is none of the anonymous, discovery or firewall-handled rows.',
        ], $problems);
    }

    /** The voter grants `account.*` to a customer account whatever the path; the guard keeps the areas apart (R-31-10, R-31-12). */
    public function testAPrincipalOfOneAreaIsRefusedOnTheRoutesOfTheOther(): void
    {
        $customer = $this->token($this->customer());
        $staff = $this->token(StaffUser::of(new Account('0193', 'customer-of-today@example.org', 'Customer', 'en', ['ROLE_CUSTOMER'], ['account.access'], 1, true)));
        $ownAccountRoutesOfToday = [
            ['GET', '/api/me/addresses', 'account.access'],
            ['POST', '/api/me/addresses', 'account.access'],
            ['GET', '/api/account/export', 'account.export'],
            ['POST', '/api/account/close', 'account.close'],
            ['POST', '/api/account/comments', 'account.access'],
        ];

        foreach ($ownAccountRoutesOfToday as [$method, $path, $action]) {
            self::assertSame(VoterInterface::ACCESS_GRANTED, $this->voter(true)->vote($customer, null, [$action]), 'The voter alone would let the customer through: ' . $action);
            self::assertSame(403, $this->guarded($customer, $method, $path, $action), $method . ' ' . $path);
            self::assertNull($this->guarded($staff, $method, $path, $action), 'A customer of today still reaches ' . $path);
        }
        self::assertSame(403, $this->guarded($staff, 'GET', '/api/customer/me', 'account.access'), 'A staff account with the customer profile holds account.access, and is still refused in the customer area.');
        self::assertNull($this->guarded($customer, 'GET', '/api/customer/me', 'account.access'));
    }

    public function testTheGuardCoversEveryRowOfTheAreaThatIsNotOpen(): void
    {
        foreach ([['GET', '/api/customer/me'], ['GET', '/api/%63ustomer/me'], ['POST', '/api/customer'], ['GET', '/api/customer/login'], ['DELETE', '/api/customer/session'], ['POST', '/api/customer/login/']] as [$method, $path]) {
            self::assertTrue(ActionMatrix::guardsCustomer($method, $path), $method . ' ' . $path);
        }

        foreach ([['POST', '/api/customer/login'], ['POST', '/api/customer/logout'], ['GET', '/api/customer/session'], ['POST', '/api/customer/register'], ['GET', '/api/customers'], ['GET', '/api/session'], ['GET', '/api/customer%2Fme']] as [$method, $path]) {
            self::assertFalse(ActionMatrix::guardsCustomer($method, $path), $method . ' ' . $path);
        }
    }

    /**
     * @param array<string, Route> $routes
     *
     * @return array{rows: list<Row>, project: list<Row>, customer: list<Row>, problems: list<string>}
     */
    private function matrix(array $routes): array
    {
        $collection = new RouteCollection();

        foreach ($routes as $name => $route) {
            $collection->add($name, $route);
        }
        $catalog = new CorePermissionCatalog();

        return new ActionMatrix(new ProfilesAllowed($catalog, $catalog), [new CustomerPrincipalActions($this->gate(true))])->of($collection);
    }

    private function voter(bool $on): ActionVoter
    {
        return new ActionVoter(new CorePermissionCatalog(), [new CustomerPrincipalActions($this->gate($on))]);
    }

    private function gate(bool $on): ModuleGate
    {
        $definitions = ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', __FILE__ . '.absent');

        foreach ([ModuleRegistry::CUSTOMER_ACCOUNT, ModuleRegistry::CUSTOMERS] as $id) {
            $definitions[$id] = ['available' => true] + $definitions[$id];
        }
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturnCallback(static fn (string $id): ?bool => \in_array($id, [ModuleRegistry::CUSTOMER_ACCOUNT, ModuleRegistry::CUSTOMERS], true) ? $on : null);

        return new ModuleGate($definitions, $states, new NullLogger());
    }

    /** @return int|null the status the guard answers with, null when the request passes */
    private function guarded(UsernamePasswordToken $token, string $method, string $path, string $action): ?int
    {
        $tokens = new TokenStorage();
        $tokens->setToken($token);
        $guard = new ActionGuard(new AuthorizationChecker($tokens, new AccessDecisionManager([$this->voter(true), new AuthenticatedVoter(new AuthenticationTrustResolver())])), $tokens);
        $request = Request::create($path, $method);
        $request->attributes->set(ActionMatrix::ACTION, $action);
        $request->attributes->set(ActionMatrix::FRESH, false);

        try {
            $guard(new RequestEvent(self::createStub(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST));
        } catch (HttpExceptionInterface $refused) {
            return $refused->getStatusCode();
        }

        return null;
    }

    private function customer(bool $active = true): CustomerUser
    {
        return CustomerUser::of(new CustomerAccount('0191', new PersonId('0193'), new CustomerId('0192'), 1, $active, null));
    }

    private function token(UserInterface $user): UsernamePasswordToken
    {
        return new UsernamePasswordToken($user, 'customer', $user->getRoles());
    }
}
