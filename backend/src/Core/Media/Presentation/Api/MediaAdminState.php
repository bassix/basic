<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

/** @implements ProviderInterface<Response>
 * @implements ProcessorInterface<mixed, Response> */
final readonly class MediaAdminState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private MediaAdmin $admin, private AuthorizationCheckerInterface $authorization, private ?TokenStorageInterface $tokens = null)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $request = $context['request'] ?? null;
        $page = $request instanceof Request ? $request->query->getString('page', '1') : '1';
        $limit = $request instanceof Request ? $request->query->getString('limit', '20') : '20';

        if (1 !== preg_match('/^[1-9][0-9]{0,5}$/D', $page) || 1 !== preg_match('/^[1-9][0-9]{0,2}$/D', $limit)) {
            throw new BadRequestHttpException();
        }

        return $this->response($this->admin->read(isset($uriVariables['id']) ? (string) $uriVariables['id'] : null, $request instanceof Request ? $request->query->getString('q') : '', (int) $page, (int) $limit, $operation instanceof HttpOperation && str_ends_with($operation->getUriTemplate() ?? '', '/usages'), $request instanceof Request ? $request->query->getString('sort', 'date') : 'date', $request instanceof Request ? $request->query->getString('order', 'desc') : 'desc', $request instanceof Request ? $request->query->getString('folder', 'root') : 'root', $request instanceof Request ? $request->query->getString('scope', 'folder') : 'folder', $this->released($request), $this->trashed($request), $this->kind($request), $this->containing($request)));
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): Response
    {
        $uri = $operation instanceof HttpOperation ? ($operation->getUriTemplate() ?? '') : '';

        if (str_ends_with($uri, '/trash') || str_ends_with($uri, '/restore')) {
            if (!(($context['request'] ?? null) instanceof Request)) {
                throw new BadRequestHttpException();
            }
            $body = MediaInput::body($context['request']);
            $trash = str_ends_with($uri, '/trash');

            if ([] !== array_diff(array_keys($body), $trash ? ['version', 'confirm', 'usageRevision'] : ['version']) || !is_int($body['version'] ?? null) || $body['version'] < 1 || (array_key_exists('confirm', $body) && !is_bool($body['confirm'])) || (array_key_exists('usageRevision', $body) && (!is_string($body['usageRevision']) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $body['usageRevision'])))) {
                throw new Rejected(Rejection::Validation);
            }
            $id = (string) ($uriVariables['id'] ?? '');

            $item = $this->change($id, null, $body['version'], $body['confirm'] ?? false, $body['usageRevision'] ?? null, $trash ? 'trash' : 'restore') ?? throw new \LogicException('Missing lifecycle result.');

            return $this->response($this->authorization->isGranted('media.read', $id) ? $item : MediaAdminProjection::acknowledgement($item));
        }
        $patch = null;
        $request = $context['request'] ?? null;
        $version = null;
        $confirm = false;
        $revision = null;

        if ($operation instanceof Delete && $request instanceof Request) {
            $raw = $request->query->getString('version');

            if (1 !== preg_match('/^[1-9][0-9]{0,8}$/D', $raw) || !in_array($request->query->getString('confirm'), ['', 'true', 'false'], true)) {
                throw new BadRequestHttpException();
            }
            $version = (int) $raw;
            $confirm = 'true' === $request->query->getString('confirm');
            $revision = $request->query->getString('usageRevision');

            if ('' !== $revision && 1 !== preg_match('/^[a-f0-9]{64}$/D', $revision)) {
                throw new BadRequestHttpException();
            }
        }

        if (!$operation instanceof Delete) {
            $request = $context['request'] ?? null;

            if (!$request instanceof Request || 'application/merge-patch+json' !== strtolower(trim(explode(';', $request->headers->get('Content-Type', ''))[0]))) {
                throw new HttpException(415);
            }

            if (\strlen($request->getContent()) > 32000) {
                throw new HttpException(413);
            }

            try {
                $body = json_decode($request->getContent(), false, 4, \JSON_THROW_ON_ERROR);
            } catch (\JsonException) {
                throw new BadRequestHttpException();
            }
            $patch = $body instanceof \stdClass ? get_object_vars($body) : throw new BadRequestHttpException();
        }

        $item = $this->change((string) ($uriVariables['id'] ?? ''), $patch, $version, $confirm, $revision);

        return null === $item ? new Response(status: 204) : $this->response($item);
    }

    /** @param array<string, mixed>|null $patch
     * @return array<string, mixed>|null */
    private function change(string $id, ?array $patch, ?int $version, bool $confirm, ?string $revision, ?string $action = null): ?array
    {
        try {
            return $this->admin->change($id, $patch, $version, $confirm, $revision, $action, $this->tokens?->getToken()?->getUserIdentifier() ?? 'system');
        } catch (Rejected $error) {
            if (Rejection::InUse === $error->reason && !$this->authorization->isGranted('media.read', $id)) {
                throw new Rejected(Rejection::InUse, previous: $error, members: ['items' => [], ...(isset($error->members['revision']) ? ['revision' => $error->members['revision']] : [])]);
            }

            throw $error;
        }
    }

    private function trashed(mixed $request): bool
    {
        return match ($request instanceof Request ? $request->query->getString('trashed', 'false') : 'false') {
            'false' => false,
            'true'  => true,
            default => throw new BadRequestHttpException(),
        };
    }

    private function kind(mixed $request): ?string
    {
        $raw = $request instanceof Request ? $request->query->getString('kind') : '';

        return match ($raw) {
            ''                  => null,
            'image', 'document' => $raw,
            default             => throw new BadRequestHttpException(),
        };
    }

    private function containing(mixed $request): ?string
    {
        $raw = $request instanceof Request ? $request->query->getString('containing') : '';

        if ('' !== $raw && !Uuid::isValid($raw)) {
            throw new BadRequestHttpException();
        }

        return '' === $raw ? null : strtolower($raw);
    }

    private function released(mixed $request): ?bool
    {
        $raw = $request instanceof Request ? $request->query->getString('released') : '';

        return match ($raw) {
            ''      => null,
            'true'  => true,
            'false' => false,
            default => throw new BadRequestHttpException(),
        };
    }

    /** @param array<string, mixed> $data */
    private function response(array $data): JsonResponse
    {
        if (isset($data['alt'])) {
            $data = $this->jsonItem($data);
        } elseif (isset($data['total'])) {
            $data['items'] = array_map($this->jsonItem(...), $data['items']);
        }

        return new JsonResponse($data);
    }

    /** @param array<string, mixed> $item
     * @return array<string, mixed> */
    private function jsonItem(array $item): array
    {
        return array_replace($item, ['alt' => (object) $item['alt'], 'title' => (object) $item['title'], 'caption' => (object) $item['caption']]);
    }
}
