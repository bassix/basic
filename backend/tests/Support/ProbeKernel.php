<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\ProjectPermissionCatalog;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Shared\Application\AntiSpam\AntiSpamChain;
use App\Core\Shared\Application\AntiSpam\IntakeCounter;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Module\ModuleRegistry;
use App\Kernel;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\Compiler\CompilerPassInterface;
use Symfony\Component\DependencyInjection\Compiler\PassConfig;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Definition;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;

/**
 * The application kernel plus test-only probes that production never contains: public aliases for services that no
 * code consumes yet (so the container would remove them), one rate limiter definition, a settable intake counter for the
 * anti-spam chain, a recording handler of ContactRequestReceived, one contact form extension, two routes under /api
 * whose controllers throw, one admin mutation behind the CSRF matrix, an admin resource with a spy provider, two admin
 * routes without a catalogued action and one module of a build-out with its route and its grants (R-42-13); in person
 * mode also three routes of the customer area behind the action guard. Tests opt in by returning this kernel from
 * `createKernel()`.
 *
 * `TEST_CUSTOMER_MODEL=person` makes the customer area (`customer_account`) available in every test of this kernel:
 * the second run of the identity tests (plan 31, AK-31-32). `PersonKernel` does the same for the tests of the person
 * model alone. Each mode has its own cache directory.
 */
class ProbeKernel extends Kernel
{
    public const string ALIAS_LOCK_FACTORY = 'test.lock_factory';

    public const string ALIAS_RATE_LIMITER = 'test.rate_limiter';

    public const string ALIAS_MAIL_DISPATCHER = 'test.mail_dispatcher';

    public const string ALIAS_QUEUE_BACKLOG = 'test.queue_backlog';
    public const string ALIAS_ANTI_SPAM = 'test.anti_spam';

    public const string ALIAS_CONTACT_IP_LIMITER = 'test.contact_ip_limiter';

    public const string ROUTE_FAILURE = '/api/_probe/failure';

    public const string ROUTE_THROTTLED = '/api/_probe/throttled';

    public const string ROUTE_ADMIN_MUTATION = '/api/admin/_probe';

    public const string ROUTE_ADMIN_RECORDS = '/api/admin/_probe/records';

    public const string ROUTE_ADMIN_UNCATALOGUED = '/api/admin/_probe/uncatalogued';

    public const string ROUTE_ADMIN_UNKNOWN_ACTION = '/api/admin/_probe/unknown-action';

    public const string ROUTE_CUSTOMER = '/api/customer/_probe';

    public const string ROUTE_CUSTOMER_STAFF_ACTION = '/api/customer/_probe/staff-action';

    public const string ROUTE_CUSTOMER_NO_ACTION = '/api/customer/_probe/no-action';

    public const string PROJECT_MODULE = 'project_probe';

    public const string PROJECT_ACTION = 'project.probe.read';

    public const string ROUTE_PROJECT_MODULE = '/api/admin/project/probe/items';

    #[\Override]
    public function boot(): void
    {
        if (!$this->booted) {
            TestKernelCache::refresh($this->getProjectDir(), $this->getCacheDir());
        }

        parent::boot();
    }

    // Own cache directories: router and container caches of the probe kernel must not mix with the real kernel's.
    #[\Override]
    public function getCacheDir(): string
    {
        return $this->getProjectDir() . '/var/cache/' . $this->environment . ($this->personModel() ? '_probe_person' : '_probe');
    }

    #[\Override]
    public function getBuildDir(): string
    {
        return $this->getCacheDir();
    }

    #[\Override]
    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);

        $person = $this->personModel();
        $loader->load(static function (ContainerBuilder $container) use ($person): void {
            // Optional customer contracts reuse this container rather than compiling a second probe kernel.
            $root = \dirname(__DIR__, 2);
            $config = $root . '/config';
            $modules = ModuleManifest::load($config . '/modules.yaml', $config . '/project/modules.yaml', $root . '/tests/Fixtures/modules-project.yaml', true);
            // The grants of the build-out module, beside whatever the project permission file holds.
            $permissions = ProjectPermissionCatalog::load($config . '/project/permissions.yaml');

            foreach ([Profile::Admin, Profile::Editorial] as $profile) {
                $permissions[$profile->value][] = self::PROJECT_ACTION;
            }
            ModuleManifest::assertGranted($modules, array_merge(...array_values($permissions)));
            $container->setParameter('app.project_permissions', $permissions);
            $modules['customers']['available'] = true;
            $modules['customers']['default'] = true;
            $modules[ModuleRegistry::CUSTOMER_ACCOUNT]['available'] = $person;
            $container->setParameter('app.modules', $modules);
            $container->loadFromExtension('framework', [
                'rate_limiter' => [
                    'limiters' => ['probe' => ['policy' => 'fixed_window', 'limit' => 1, 'interval' => '1 hour']],
                ],
            ]);
            // After the real handler (PlanContactMails, priority 0): a throw here rolls back the planned mails as well.
            $container->register(RecordingContactRequestHandler::class)->setAutowired(true)
                ->addTag('messenger.message_handler', ['bus' => 'event.bus', 'priority' => -10]);
            $container->register(ProbeContactFormExtension::class)->addTag('app.contact_form_extension');
            // A test-only admin resource behind the action guard, with a spy provider.
            $container->loadFromExtension('api_platform', ['mapping' => ['paths' => [__DIR__ . '/Api']]]);
            $container->register(ProbeAdminRecordProvider::class)->addTag('api_platform.state_provider');
            $container->addCompilerPass(new class() implements CompilerPassInterface {
                public function process(ContainerBuilder $container): void
                {
                    $container->setAlias(ProbeKernel::ALIAS_LOCK_FACTORY, 'lock.default.factory')->setPublic(true);
                    $container->setAlias(ProbeKernel::ALIAS_RATE_LIMITER, 'limiter.probe')->setPublic(true);
                    // The Mail ports have no consumer before the contact use case (#262); the probes keep them in the container.
                    $container->setAlias(ProbeKernel::ALIAS_MAIL_DISPATCHER, MailDispatcher::class)->setPublic(true);
                    $container->setAlias(ProbeKernel::ALIAS_QUEUE_BACKLOG, QueueBacklog::class)->setPublic(true);
                    $container->setAlias(ProbeKernel::ALIAS_ANTI_SPAM, AntiSpamChain::class)->setPublic(true);
                    $container->setAlias(ProbeKernel::ALIAS_CONTACT_IP_LIMITER, 'limiter.contact_ip')->setPublic(true);
                    $container->setDefinition(IntakeCounter::class, new Definition(ProbeIntakeCounter::class));
                }
            }, PassConfig::TYPE_BEFORE_OPTIMIZATION);
        });
    }

    #[\Override]
    public function loadRoutes(LoaderInterface $loader): RouteCollection
    {
        $routes = parent::loadRoutes($loader);
        $routes->add('probe_failure', new Route(self::ROUTE_FAILURE, ['_controller' => ProbeFailureController::class]));
        $routes->add('probe_throttled', new Route(self::ROUTE_THROTTLED, ['_controller' => ProbeThrottledController::class]));
        // Any signed-in staff member may reach the mutation probe (me.read), so the CSRF matrix tests sign in first.
        $routes->add('probe_admin_mutation', new Route(self::ROUTE_ADMIN_MUTATION, ['_controller' => ProbeMutationController::class, '_action' => 'me.read']));
        $routes->add('probe_admin_uncatalogued', new Route(self::ROUTE_ADMIN_UNCATALOGUED, ['_controller' => ProbeMutationController::class]));
        $routes->add('probe_admin_unknown_action', new Route(self::ROUTE_ADMIN_UNKNOWN_ACTION, ['_controller' => ProbeMutationController::class, '_action' => 'news.read']));

        $defaults = ['_controller' => ProbeMutationController::class, '_action' => self::PROJECT_ACTION];
        $routes->add('project_probe_items', new Route(self::ROUTE_PROJECT_MODULE, $defaults, methods: ['GET']));

        foreach (['/api/account', '/api/account/_probe'] as $index => $path) {
            $routes->add('customer_probe_' . $index, new Route($path, ['_controller' => ProbeMutationController::class, '_action' => 'me.read']));
        }

        if ($this->personModel()) {
            // The customer area behind the action guard: one row a customer account may read, one no customer holds,
            // and one without an action, which must stay closed (plan 31, R-31-14, R-31-22, R-31-23).
            $routes->add('customer_area_probe', new Route(self::ROUTE_CUSTOMER, ['_controller' => ProbeMutationController::class, '_action' => 'account.access'], methods: ['GET']));
            $routes->add('customer_area_probe_staff', new Route(self::ROUTE_CUSTOMER_STAFF_ACTION, ['_controller' => ProbeMutationController::class, '_action' => 'me.read'], methods: ['GET']));
            $routes->add('customer_area_probe_open', new Route(self::ROUTE_CUSTOMER_NO_ACTION, ['_controller' => ProbeMutationController::class], methods: ['GET']));
        }

        return $routes;
    }

    /** Whether this is the second run of the identity tests, for the few assertions that differ between the models. */
    public static function personRun(): bool
    {
        return 'person' === ($_SERVER['TEST_CUSTOMER_MODEL'] ?? getenv('TEST_CUSTOMER_MODEL'));
    }

    /** `APP_MODULES_AVAILABLE` has no effect in the test environment, so the tests choose the model here. */
    protected function personModel(): bool
    {
        return self::personRun();
    }
}
