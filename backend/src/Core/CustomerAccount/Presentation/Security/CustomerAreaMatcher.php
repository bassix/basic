<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\Shared\Application\RequestArea;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestMatcherInterface;

/** The `customer` firewall: every path of the customer area, by the shared classification (plan 31, R-31-11). */
final class CustomerAreaMatcher implements RequestMatcherInterface
{
    public function matches(Request $request): bool
    {
        return RequestArea::isCustomer($request->getPathInfo());
    }
}
