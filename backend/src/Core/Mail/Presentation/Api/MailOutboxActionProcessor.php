<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Mail\Application\MailSourceVersionConflict;
use App\Core\Mail\Application\ResendMail;
use App\Core\Mail\Application\RetryMailArchive;
use App\Core\Mail\Presentation\Api\Resource\MailOutboxAction;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;

/** @implements ProcessorInterface<mixed,MailOutboxAction> */
final readonly class MailOutboxActionProcessor implements ProcessorInterface
{
    public const string ARCHIVE_RETRY = '/admin/outbox/{id}/archive-retry';

    public const string RESEND = '/admin/outbox/{id}/resend';

    public function __construct(private ResendMail $resend, private RetryMailArchive $retry)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): MailOutboxAction
    {
        $id = (string) ($uriVariables['id'] ?? '');
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() : null;

        if (self::ARCHIVE_RETRY === $template) {
            try {
                $archive = $this->retry->retry($id);

                return new MailOutboxAction($id, archiveId: $archive->id, status: 'pending');
            } catch (\DomainException|\RuntimeException) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'archive', 'code' => 'source_or_account_unavailable']]);
            }
        }

        if (self::RESEND !== $template) {
            throw new \LogicException('Unknown outbox operation.');
        }

        if (\strlen($request->getContent()) > 1024) {
            throw new BadRequestHttpException();
        }

        try {
            $body = json_decode($request->getContent(), true, 4, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || array_keys($body) !== ['version'] || !\is_int($body['version']) || $body['version'] < 1) {
            throw new BadRequestHttpException();
        }

        try {
            return new MailOutboxAction($id, intentId: $this->resend->send($id, $body['version']));
        } catch (MailSourceVersionConflict $conflict) {
            throw new Rejected('source_gone' === $conflict->getMessage() ? Rejection::MailSourceGone : Rejection::VersionConflict);
        }
    }
}
