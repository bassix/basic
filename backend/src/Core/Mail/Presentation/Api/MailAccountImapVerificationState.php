<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Mail\Application\MailAccountVersionConflict;
use App\Core\Mail\Application\VerifyMailAccountImap;
use App\Core\Mail\Presentation\Api\Resource\MailAccountImapVerification;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/** @implements ProcessorInterface<mixed,MailAccountImapVerification> */
final readonly class MailAccountImapVerificationState implements ProcessorInterface
{
    public function __construct(private VerifyMailAccountImap $verify)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): MailAccountImapVerification
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request || \strlen($request->getContent()) > 1024) {
            throw new BadRequestHttpException();
        }

        try {
            $body = json_decode($request->getContent(), true, 4, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || array_keys($body) !== ['version'] || !\is_int($body['version'] ?? null)) {
            throw new BadRequestHttpException();
        }

        try {
            return new MailAccountImapVerification(...$this->verify->verify($body['version']));
        } catch (MailAccountVersionConflict) {
            throw new ConflictHttpException('The account version is stale; reload before verifying.');
        }
    }
}
