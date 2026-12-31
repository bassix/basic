<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Comment\Application\SubmitComment;
use App\Core\Comment\Presentation\Api\Resource\CommentReceipt;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormTokens;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\UnsupportedMediaTypeHttpException;

/** @implements ProcessorInterface<mixed, CommentReceipt> */
final readonly class CommentProcessor implements ProcessorInterface
{
    private const int MAX_BODY_BYTES = 65536;

    public function __construct(private SubmitComment $submit)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): CommentReceipt
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if (1 !== preg_match('~^application/json\s*(?:;|$)~i', trim((string) $request->headers->get('Content-Type')))) {
            throw new UnsupportedMediaTypeHttpException();
        }
        $body = $request->getContent();

        if (\strlen($body) > self::MAX_BODY_BYTES) {
            throw new HttpException(413);
        }

        try {
            $payload = json_decode($body, true, 8, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($payload) || !str_starts_with(ltrim($body), '{')) {
            throw new BadRequestHttpException();
        }

        if (isset($payload['parent']) && !\is_string($payload['parent'])) {
            $payload['parent'] = 'invalid';
        }
        ($this->submit)(Submission::fromRequest($request, FormTokens::COMMENT, $payload));

        return new CommentReceipt();
    }
}
