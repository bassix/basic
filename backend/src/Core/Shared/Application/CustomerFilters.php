<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

/** A list may remain available for privacy work while its module is off. Related records may not. */
final readonly class CustomerFilters
{
    public function __construct(private ModuleGate $modules, private AuthorizationCheckerInterface $authorization)
    {
    }

    /** @param array<string, mixed> $query */
    public function read(array $query, string $module): ?CustomerFilter
    {
        if (!array_key_exists('customer', $query) && !array_key_exists('member', $query)) {
            return null;
        }

        if (!$this->authorization->isGranted('customers.read') || !$this->modules->isActive(ModuleRegistry::CUSTOMERS) || !$this->modules->isActive($module)) {
            throw new AccessDeniedException();
        }

        return new CustomerFilter($this->id($query['customer'] ?? null), array_key_exists('member', $query) ? $this->id($query['member']) : null);
    }

    private function id(mixed $value): string
    {
        if (!\is_string($value) || !Uuid::isValid($value)) {
            throw new Rejected(Rejection::Validation);
        }

        return strtolower($value);
    }
}
