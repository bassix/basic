<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Comment\Application\CommentAdministration;
use App\Core\Comment\Presentation\Api\Resource\AdminCommentBulk;
use App\Core\Comment\Presentation\Api\Resource\AdminCommentCollection;
use App\Core\Comment\Presentation\Api\Resource\AdminCommentDetail;
use App\Core\Comment\Presentation\Api\Resource\AdminCommentReply;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** @implements ProviderInterface<AdminCommentCollection|AdminCommentDetail>
 * @implements ProcessorInterface<mixed, AdminCommentBulk|AdminCommentReply>
 */
final readonly class AdminCommentState implements ProviderInterface, ProcessorInterface
{
    private const int MAX_BODY_BYTES = 32000;

    public function __construct(private CommentAdministration $comments)
    {
    }

    public function provide(
        Operation $operation,
        array $uriVariables = [],
        array $context = [],
    ): AdminCommentCollection|AdminCommentDetail {
        if (isset($uriVariables['id'])) {
            return new AdminCommentDetail(...$this->comments->detail((string) $uriVariables['id']));
        }
        $request = $context['request'] ?? null;
        $result = $this->comments->listing($request instanceof Request ? $request->query->all() : []);

        return new AdminCommentCollection(...$result);
    }

    public function process(
        mixed $data,
        Operation $operation,
        array $uriVariables = [],
        array $context = [],
    ): AdminCommentBulk|AdminCommentReply {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $raw = $request->getContent();

        if (\strlen($raw) > self::MAX_BODY_BYTES) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 8, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || !str_starts_with(ltrim($raw), '{')) {
            throw new BadRequestHttpException();
        }

        return AdminCommentBulk::class === $operation->getClass()
            ? new AdminCommentBulk($this->comments->bulk($body))
            : new AdminCommentReply($this->comments->reply((string) ($uriVariables['id'] ?? ''), $body));
    }
}
