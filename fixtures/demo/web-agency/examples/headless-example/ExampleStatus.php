<?php

declare(strict_types=1);

namespace App\Project\Presentation;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;

final class ExampleStatus
{
    #[Route('/api/example/status', methods: ['GET'])]
    public function __invoke(): JsonResponse
    {
        return new JsonResponse(['stage' => 'review', 'approved' => false]);
    }
}
