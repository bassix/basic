<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ProjectPrivacy;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;
use Symfony\Component\HttpKernel\Exception\UnsupportedMediaTypeHttpException;
use Symfony\Component\Routing\Attribute\Route;

/** The manifest of starter and project modules is small and returned in full; no growing collection or private configuration. */
#[AsController]
final readonly class ModuleController
{
    public function __construct(private ModuleGate $modules, private Security $security, private ProjectPrivacy $projects)
    {
    }

    #[Route('/api/admin/modules', name: 'modules_list', defaults: ['_action' => 'modules.read'], methods: ['GET'])]
    public function index(): JsonResponse
    {
        return new JsonResponse($this->announced(), headers: ['Cache-Control' => 'no-store']);
    }

    #[Route('/api/admin/modules/{id}', name: 'modules_update', requirements: ['id' => '[a-z][a-z0-9_]{0,31}'], defaults: ['_action' => 'modules.write', '_fresh_password' => true], methods: ['PUT'])]
    public function update(Request $request, string $id): JsonResponse
    {
        if (1 !== preg_match('~^application/json\\s*(?:;|$)~i', trim((string) $request->headers->get('Content-Type')))) {
            throw new UnsupportedMediaTypeHttpException();
        }

        if (\strlen($request->getContent()) > 256) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($request->getContent(), true, 4, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        $keys = ['active', 'confirmed', 'confirmPrivacy', 'disclosureVersion', 'cascade'];

        if (!is_array($body) || [] !== array_diff(array_keys($body), $keys) || !is_bool($body['active'] ?? null)) {
            throw new UnprocessableEntityHttpException();
        }
        $confirmation = !array_key_exists('confirmPrivacy', $body) || \is_bool($body['confirmPrivacy']);

        if (!$confirmation || (array_key_exists('cascade', $body) && !\is_bool($body['cascade']))) {
            throw new UnprocessableEntityHttpException();
        }

        $disclosure = $this->projects->disclosure($id);

        if (array_key_exists('disclosureVersion', $body) && (!is_string($body['disclosureVersion']) || !$body['active'] || null === $disclosure)) {
            throw new UnprocessableEntityHttpException();
        }

        if (null !== $disclosure || (ModuleRegistry::all()[$id]->requiresPrivacyConfirmation ?? false)) {
            $module = array_find($this->modules->all(), static fn (array $row): bool => $id === $row['id']);

            if (true !== ($module['available'] ?? null)) {
                throw new NotFoundHttpException();
            }

            if ($body['active'] && null !== $disclosure && $disclosure['version'] !== ($body['disclosureVersion'] ?? null)) {
                throw new UnprocessableEntityHttpException();
            }

            if ($body['active'] && (null !== $disclosure || !$this->modules->isActive($id)) && true !== ($body['confirmPrivacy'] ?? null)) {
                throw new UnprocessableEntityHttpException("Confirm the $id privacy text before activation.");
            }
        }

        if (true !== ($body['confirmed'] ?? null)) {
            throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation, violations: [['field' => 'confirmed', 'code' => 'confirmation_required']]);
        }

        try {
            $this->modules->change($id, $body['active'], actor: $this->security->getUser()?->getUserIdentifier() ?? 'unknown', cascade: $body['cascade'] ?? false);
        } catch (\OutOfBoundsException) {
            throw new NotFoundHttpException();
        }

        return $this->index();
    }

    /**
     * The modules as the Modules page shows them. A module that is not announced (`StarterModule::$announced`) is
     * left out while this installation lacks it, also from the `usedBy` of the modules it requires.
     *
     * @return list<array<string, mixed>>
     */
    private function announced(): array
    {
        $rows = $this->modules->all();
        $registry = ModuleRegistry::all();
        $silent = [];

        foreach ($rows as $index => $row) {
            $disclosure = $this->projects->disclosure($row['id']);

            if ($row['available'] && null !== $disclosure) {
                $rows[$index]['disclosure'] = $disclosure;
            }

            if (true !== $row['available'] && false === ($registry[$row['id']] ?? null)?->announced) {
                $silent[] = $row['id'];
            }
        }

        if ([] === $silent) {
            return $rows;
        }
        $shown = [];

        foreach ($rows as $row) {
            if (!\in_array($row['id'], $silent, true)) {
                $shown[] = array_replace($row, ['usedBy' => array_values(array_diff($row['usedBy'], $silent))]);
            }
        }

        return $shown;
    }
}
