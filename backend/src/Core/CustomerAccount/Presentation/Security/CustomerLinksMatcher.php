<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\Shared\Application\RequestArea;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestMatcherInterface;

/**
 * The `customer_links` firewall: exactly the eight anonymous rows of plan 31, section 6.1 (R-31-32). It is stateless,
 * so these paths never restore a session or a remembered device, with any method.
 */
final class CustomerLinksMatcher implements RequestMatcherInterface
{
    public function matches(Request $request): bool
    {
        return RequestArea::isAnonymous($request->getPathInfo());
    }
}
