<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Comment\Application\ReadComments;
use App\Core\Comment\Presentation\Api\Resource\CommentCollection;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<CommentCollection> */
final readonly class CommentProvider implements ProviderInterface
{
    public function __construct(private ReadComments $read)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CommentCollection
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new NotFoundHttpException();
        }
        $query = $request->query->all();
        $post = \is_string($query['post'] ?? null) ? $query['post'] : '';
        $locale = \is_string($query['locale'] ?? null) ? $query['locale'] : '';
        $value = $query['comments'] ?? '1';
        $validPage = \is_string($value) && 1 === preg_match('/^[1-9][0-9]{0,5}$/D', $value);
        $page = $validPage ? (int) $value : 0;
        $result = ($this->read)($post, $locale, $page);

        return new CommentCollection($result->state, $result->count, $result->page, $result->pages, $result->items);
    }
}
