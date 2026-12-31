<?php

declare(strict_types=1);

namespace App\Project\Services;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\Routing\Attribute\Route;

/**
 * The module "Services" of a build-out (R-42-13; docs/extension-points.md "Project modules"): a read-only list from
 * the versioned file beside this class. The route lies under the module's prefix, so it answers 404 while the module
 * is off, and it declares the module's action, so every account without it is refused.
 */
#[AsController]
final readonly class ServicesController
{
    private const string FILE = __DIR__ . '/services.json';

    /** What the list publishes of a row; every other key stays in the file. */
    private const array FIELDS = ['name', 'area', 'purpose', 'status', 'place', 'address', 'documentation', 'nextStep'];

    #[Route('/api/admin/project/services', name: 'project_services_list', defaults: ['_action' => 'project.services.read'], methods: ['GET'])]
    public function __invoke(): JsonResponse
    {
        $rows = json_decode((string) file_get_contents(self::FILE), true, 8, \JSON_THROW_ON_ERROR);

        if (!\is_array($rows)) {
            throw new \UnexpectedValueException('The services file must hold a list.');
        }
        $published = array_flip(self::FIELDS);
        $items = [];

        foreach ($rows as $row) {
            if (\is_array($row)) {
                $items[] = array_intersect_key($row, $published);
            }
        }

        return new JsonResponse(['items' => $items]);
    }
}
