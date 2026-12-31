<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\CustomerAccountPages;
use Doctrine\DBAL\Logging\Middleware;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Reference;

/**
 * The probe kernel with the customer area available (person model, plan 31), whatever `TEST_CUSTOMER_MODEL` says. A test
 * can break one statement of the application through `StatementFault`.
 */
class PersonKernel extends ProbeKernel
{
    private readonly StatementFault $fault;

    public function __construct(string $environment, bool $debug)
    {
        parent::__construct($environment, $debug);
        $this->fault = new StatementFault();
    }

    public function statementFault(): StatementFault
    {
        return $this->fault;
    }

    #[\Override]
    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);
        $loader->load(static function (ContainerBuilder $container): void {
            $container->register(CustomerAccountPages::class)->setPublic(true);
            $container->register(StatementFault::class)->setFactory([new Reference('kernel'), 'statementFault']);
            $container->register('person_statement_fault', Middleware::class)
                ->setArguments([new Reference(StatementFault::class)])
                ->addTag('doctrine.middleware');
        });
    }

    #[\Override]
    protected function personModel(): bool
    {
        return true;
    }
}
