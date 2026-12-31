<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Person;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Customers\Application\Person\LegacyCustomer;
use App\Core\Customers\Application\Person\PersonDirectory;
use App\Core\Customers\Application\Person\PersonRecord;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Customers\Presentation\Api\Resource\Person\CustomerPerson;
use App\Core\Customers\Presentation\Api\Resource\Person\CustomerPersonList;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<CustomerPerson|CustomerPersonList> */
final readonly class PersonProvider implements ProviderInterface
{
    public function __construct(private ModuleGate $modules, private CustomerAccountPages $pages, private PersonDirectory $directory, private AuthorizationCheckerInterface $authorization, private \Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface $tokens)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerPerson|CustomerPersonList
    {
        // The action guard already checked both; the provider refuses on its own as well.
        if (!$this->authorization->isGranted('customers.read') || !$this->authorization->isGranted('admin.access')) {
            throw new AccessDeniedException();
        }
        $id = $uriVariables['id'] ?? null;

        $accounts = $this->modules->isAvailable(ModuleRegistry::CUSTOMER_ACCOUNT);

        try {
            if (\is_string($id)) {
                return CustomerPerson::of($this->directory->one(strtolower($id)), accounts: $accounts);
            }
        } catch (UnknownPerson) {
            throw new NotFoundHttpException();
        }
        $request = $context['request'] ?? null;
        $combined = $operation instanceof HttpOperation && '/admin/customer-records' === $operation->getUriTemplate();
        $page = $this->directory->page($request instanceof Request ? $request->query->all() : [], $combined, $accounts);

        $delete = $combined && $this->authorization->isGranted('customers.delete');
        $staff = $delete && $this->authorization->isGranted('users.delete');
        $restore = $delete && $this->modules->isActive(ModuleRegistry::CUSTOMERS);
        $actor = $this->tokens->getToken()?->getUser()?->getUserIdentifier();
        $rows = array_map(static function (PersonRecord|LegacyCustomer $row) use ($delete, $staff, $restore, $actor, $accounts, $combined): CustomerPerson|array {
            $allowed = $delete && (!$row instanceof LegacyCustomer || ($actor !== $row->id && (!$row->staff || $staff)));

            $item = CustomerPerson::row($row, $allowed, $restore, $accounts);

            if (!$combined || !$row instanceof PersonRecord) {
                return $item;
            }
            $extra = array_filter([
                'matchedPerson'    => $row->matchedPerson,
                'directoryContact' => $row->directoryContact,
                'accountHolder'    => $accounts ? $row->holder : null,
            ], static fn (mixed $value): bool => null !== $value);

            return [] === $extra ? $item : get_object_vars($item) + $extra;
        }, $page->items);

        return new CustomerPersonList($rows, $page->total, $page->page, $page->pages, $page->size, $page->counts, $accounts && $this->pages->available, $accounts);
    }
}
