<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\AdministerModuleSettings;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\SettingsBody;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Attribute\AsController;

#[AsController]
final readonly class ModuleSettingsController
{
    /** Both arguments come from route defaults. Never contact a provider during a visitor request. */
    public function availability(string $id, string $field, ModuleSettings $store): JsonResponse
    {
        return new JsonResponse(['available' => true === ($store->all()[$id][$field] ?? null)], headers: ['Cache-Control' => 'no-store']);
    }

    public function read(string $id, ModuleSettings $store): JsonResponse
    {
        return new JsonResponse($store->read($id), headers: ['Cache-Control' => 'no-store']);
    }

    public function replace(string $id, Request $request, AdministerModuleSettings $admin, LoggerInterface $securityLogger, Security $security): JsonResponse
    {
        $stored = $admin->replace($id, SettingsBody::read(['request' => $request]));
        $securityLogger->info('Module settings changed.', ['event' => 'settings_changed', 'result' => 'success', 'module' => $id, 'actorId' => $security->getUser()?->getUserIdentifier() ?? 'unknown']);

        return new JsonResponse($stored, headers: ['Cache-Control' => 'no-store']);
    }
}
