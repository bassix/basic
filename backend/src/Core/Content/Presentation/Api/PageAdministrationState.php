<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Content\Application\PageAdministration;
use App\Core\Content\Presentation\Api\Resource\EditorPageAction;
use App\Core\Content\Presentation\Api\Resource\EditorPageBulk;
use App\Core\Content\Presentation\Api\Resource\EditorPages;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** @implements ProviderInterface<EditorPages>
 * @implements ProcessorInterface<mixed,EditorPageAction|EditorPageBulk> */
final readonly class PageAdministrationState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private PageAdministration $pages)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): EditorPages
    {
        $request = $context['request'] ?? null;

        return new EditorPages(...$this->pages->listing($request instanceof Request ? $request->query->all() : []));
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): EditorPageAction|EditorPageBulk
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $raw = $request->getContent();

        if (strlen($raw) > 32000) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!is_array($body) || !str_starts_with(ltrim($raw), '{')) {
            throw new BadRequestHttpException();
        }

        return EditorPageBulk::class === $operation->getClass() ? new EditorPageBulk($this->pages->bulk($body)) : new EditorPageAction(...$this->pages->change((string) ($uriVariables['id'] ?? ''), (string) $request->attributes->get('_page_action'), $body));
    }
}
