<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\CustomerAccount\Application\ManageRegistrations;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerRegistration;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerRegistrationList;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<CustomerRegistrationList> */
final readonly class RegistrationAdminProvider implements ProviderInterface
{
    public function __construct(private ManageRegistrations $registrations, private ModuleGate $modules, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerRegistrationList
    {
        // The action guard already checked both; the provider refuses on its own as well.
        if (!$this->authorization->isGranted('customers.read') || !$this->authorization->isGranted('admin.access')) {
            throw new AccessDeniedException();
        }

        // Read while the customer area is off, but not without Customers (plan 31, section 6.3).
        if (!$this->modules->isActive(ModuleRegistry::CUSTOMERS)) {
            throw new NotFoundHttpException();
        }
        $request = $context['request'] ?? null;
        $page = $this->registrations->page($request instanceof Request ? $request->query->all() : []);

        return new CustomerRegistrationList(array_map(CustomerRegistration::of(...), $page->items), $page->total, $page->page, $page->pages, $page->size, $page->counts);
    }
}
