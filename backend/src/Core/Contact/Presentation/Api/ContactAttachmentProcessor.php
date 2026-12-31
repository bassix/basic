<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Contact\Application\ContactAttachmentPolicy;
use App\Core\Contact\Application\ContactAttachmentRefused;
use App\Core\Contact\Application\ReceiveContactAttachment;
use App\Core\Contact\Presentation\Api\Resource\ContactAttachmentUpload;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * Reads the multipart body of the upload step: exactly one `file`, the honeypot and the form token. A disabled policy is a
 * 404 before anything is read. The size answers 413 and every other refusal of the file is the one `validation` problem
 * (`file`, `invalid`); the use case does the rest in its fixed order.
 *
 * @implements ProcessorInterface<mixed, ContactAttachmentUpload>
 */
final readonly class ContactAttachmentProcessor implements ProcessorInterface
{
    public function __construct(private ContactAttachmentPolicy $policy, private ReceiveContactAttachment $receive)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ContactAttachmentUpload
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if (!$this->policy->enabled) {
            throw new NotFoundHttpException();
        }
        $file = $request->files->get('file');
        $honeypot = $request->request->all()['hp'] ?? '';

        if ($file instanceof UploadedFile && \in_array($file->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        try {
            if (!$file instanceof UploadedFile || !$file->isValid() || 1 !== \count($request->files->all())) {
                throw new ContactAttachmentRefused(ContactAttachmentRefused::INVALID);
            }
            $received = ($this->receive)(
                $request->getClientIp() ?? '',
                \is_scalar($honeypot) ? (string) $honeypot : 'filled',
                $request->request->all(),
                $file->getPathname(),
                (int) $file->getSize(),
                $file->getClientOriginalName(),
            );
        } catch (ContactAttachmentRefused $refused) {
            throw ContactAttachmentRefused::TOO_LARGE === $refused->reason ? new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE) : new Rejected(Rejection::Validation, violations: [['field' => 'file', 'code' => 'invalid']]);
        }

        return new ContactAttachmentUpload($received->token, $received->name, $received->bytes);
    }
}
