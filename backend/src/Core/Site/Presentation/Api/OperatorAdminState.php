<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Presentation\Api\Resource\OperatorAdmin;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * `GET` and `PUT /api/admin/operator` (R-32-21). The body is read before anything else: over 32 KiB is 413, anything
 * but one JSON object is 400; media type and origin are checked earlier by SameOriginMutationListener.
 *
 * @implements ProviderInterface<OperatorAdmin>
 * @implements ProcessorInterface<mixed, OperatorAdmin>
 */
final readonly class OperatorAdminState implements ProviderInterface, ProcessorInterface
{
    private const int MAX_BYTES = 32768;

    public function __construct(private AdministerOperator $operator)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): OperatorAdmin
    {
        $record = $this->operator->record();

        return null === $record ? throw new NotFoundHttpException() : new OperatorAdmin(...$record);
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): OperatorAdmin
    {
        return new OperatorAdmin(...$this->operator->replace(self::body($context)));
    }

    /**
     * @param array<string, mixed> $context  the state context of API Platform
     * @param int                  $maxBytes the largest body that is read at all
     *
     * @return array<array-key, mixed> the members of the JSON object in the body
     */
    public static function body(array $context, int $maxBytes = self::MAX_BYTES): array
    {
        $request = $context['request'] ?? null;
        $body = $request instanceof Request ? $request->getContent() : throw new BadRequestHttpException();

        if (\strlen($body) > $maxBytes) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        try {
            $payload = json_decode($body, true, 8, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        // `{}` and `[]` both decode to an empty array: only a body that is a JSON object counts.
        return \is_array($payload) && str_starts_with(ltrim($body), '{') ? $payload : throw new BadRequestHttpException();
    }
}
