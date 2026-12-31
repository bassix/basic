<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use Symfony\Component\Routing\Attribute\Route;

/** Routes for the firewall: LoginAuthenticator answers `POST /api/login`, the logout listener `POST /api/logout`. */
final readonly class SessionRouteController
{
    #[Route('/api/login', name: 'api_login', methods: ['POST'])]
    #[Route('/api/logout', name: 'api_logout', methods: ['POST'])]
    public function __invoke(): never
    {
        throw new \LogicException('The staff firewall answers this route before any controller.');
    }
}
