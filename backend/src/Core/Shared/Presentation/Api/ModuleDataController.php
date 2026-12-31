<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\ModuleDataDeletion;
use App\Core\Shared\Application\ModuleDeletionActor;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Exception\UnsupportedMediaTypeHttpException;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Routing\Attribute\Route;

#[AsController]
final readonly class ModuleDataController
{
    public function __construct(
        private ModuleGate $modules,
        private ModuleDataDeletion $deletion,
        private Security $security,
        private LoggerInterface $securityLogger,
        private ModuleDeletionActor $staff,
        #[Autowire(service: 'limiter.module_deletion')]
        private RateLimiterFactory $budget,
    ) {
    }

    #[Route('/api/admin/modules/{id}/data', name: 'module_data_counts', defaults: ['_action' => 'modules.write'], methods: ['GET'])]
    public function counts(string $id): JsonResponse
    {
        $active = $this->active($id);
        $counts = $this->deletion->counts($id);

        return new JsonResponse(['counts' => $counts, 'active' => $active, 'total' => array_sum($counts)], headers: ['Cache-Control' => 'no-store']);
    }

    // The operation itself verifies the password on every personal-data request, even after a full login.
    #[Route('/api/admin/modules/{id}/data', name: 'module_data_delete', defaults: ['_action' => 'modules.write', '_fresh_password' => false], methods: ['POST'])]
    public function delete(string $id, Request $request): JsonResponse
    {
        $active = $this->active($id);
        $actor = $this->staff->id();

        try {
            return $this->confirm($id, $request, $actor, $active);
        } catch (Rejected|HttpException $error) {
            $this->securityLogger->notice('Module data deletion refused.', [
                'actor'  => $actor,
                'module' => $id,
                'reason' => $error instanceof Rejected ? $error->reason->value : $error->getStatusCode(),
            ]);

            throw $error;
        }
    }

    private function confirm(string $id, Request $request, string $actor, bool $active): JsonResponse
    {
        $this->limit($actor);

        $definition = ModuleRegistry::all()[$id];

        if (!$definition->deletionRequiresPassword && !$this->security->isGranted('IS_AUTHENTICATED_FULLY')) {
            throw new Rejected(Rejection::PasswordConfirmationRequired);
        }

        if (1 !== preg_match('~^application/json\s*(?:;|$)~i', trim((string) $request->headers->get('Content-Type')))) {
            throw new UnsupportedMediaTypeHttpException();
        }

        if (\strlen($request->getContent()) > 8192) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($request->getContent(), true, 4, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || [] !== array_diff(array_keys($body), ['name', 'total', 'password', 'active'])
            || !\in_array($body['name'] ?? null, $definition->deletionLabels, true) || !\is_int($body['total'] ?? null)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (($body['active'] ?? null) !== $active) {
            throw new Rejected(Rejection::StateConflict);
        }

        if ($definition->deletionRequiresPassword) {
            $this->staff->confirmPassword($body['password'] ?? null, $request->getClientIp() ?? 'unknown');
        }
        $queued = $this->deletion->request($id, $actor, $body['total']);

        return new JsonResponse(['queued' => $queued], $queued ? 202 : 200, ['Cache-Control' => 'no-store']);
    }

    private function active(string $id): bool
    {
        foreach ($this->modules->all() as $module) {
            if ($id === $module['id'] && [] !== (ModuleRegistry::all()[$id]->erasers ?? []) && $module['available'] && 'starter' === $module['origin']) {
                return $module['active'];
            }
        }

        throw new NotFoundHttpException();
    }

    private function limit(string $actor): void
    {
        try {
            $limit = $this->budget->create(hash('sha256', $actor))->consume();
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if (!$limit->isAccepted()) {
            throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
        }
    }
}
