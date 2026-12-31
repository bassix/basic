<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Stands in for an admin mutation behind the CSRF matrix: GET and HEAD read only, every other method decodes the JSON
 * body (malformed: 400) and reports that it was reached.
 */
final class ProbeMutationController
{
    public function __invoke(Request $request): JsonResponse
    {
        if ($request->isMethodSafe()) {
            return new JsonResponse(['mutated' => false]);
        }

        try {
            json_decode($request->getContent(), true, 8, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return new JsonResponse(['error' => 'malformed'], Response::HTTP_BAD_REQUEST);
        }

        return new JsonResponse(['mutated' => true]);
    }
}
