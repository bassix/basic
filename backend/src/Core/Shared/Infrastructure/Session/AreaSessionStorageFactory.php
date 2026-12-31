<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Session;

use App\Core\Shared\Application\RequestArea;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Session\Storage\SessionStorageFactoryInterface;
use Symfony\Component\HttpFoundation\Session\Storage\SessionStorageInterface;

/**
 * Chooses the session cookie and the session table from the path alone (plan 31, R-31-15): the customer area gets the
 * customer storage, every other request the staff storage of today. Nothing else takes part in the choice, no cookie,
 * header or body, so a session id sent under one area's cookie is only ever looked up in that area's table (R-31-16).
 */
final readonly class AreaSessionStorageFactory implements SessionStorageFactoryInterface
{
    public function __construct(private SessionStorageFactoryInterface $staff, private SessionStorageFactoryInterface $customer)
    {
    }

    public function createStorage(?Request $request): SessionStorageInterface
    {
        $customer = $request instanceof Request && RequestArea::isCustomer($request->getPathInfo());

        return ($customer ? $this->customer : $this->staff)->createStorage($request);
    }
}
