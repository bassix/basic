<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Contact\Application\ReadContactReplies;
use App\Core\Contact\Application\SendContactReply;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Presentation\Api\Resource\ContactReplyPreview;
use App\Core\Contact\Presentation\Api\Resource\ContactReplyResult;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\User\UserInterface;

/** @implements ProcessorInterface<mixed, ContactReplyResult|ContactReplyPreview> */
final readonly class ContactReplyProcessor implements ProcessorInterface
{
    public function __construct(private SendContactReply $send, private ReadContactReplies $read, private Security $security)
    {
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ContactReplyResult|ContactReplyPreview
    {
        $request = $context['request'] ?? null;
        $body = $request instanceof Request ? $request->getContent() : throw new BadRequestHttpException();

        if (\strlen($body) > 100000) {
            throw new HttpException(413);
        }

        try {
            $input = json_decode($body, true, 4, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($input) || !str_starts_with(ltrim($body), '{') || [] !== array_diff(array_keys($input), ['id', 'message', 'quote']) || (array_key_exists('quote', $input) && !\is_bool($input['quote'])) || !\is_string($input['id'] ?? null) || !\is_string($input['message'] ?? null)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $contactId = (string) ($uriVariables['id'] ?? '');

        try {
            if (ContactReplyPreview::class === $operation->getClass()) {
                $preview = $this->send->preview($contactId, $input['id'], $input['message'], $input['quote'] ?? true);

                return new ContactReplyPreview(...$preview);
            }

            $actor = $this->security->getUser();

            if (!$actor instanceof UserInterface) {
                throw new \LogicException('A contact reply requires an authenticated staff member.');
            }

            return ContactReplyResult::of($this->read->view($this->send->send($contactId, $input['id'], $input['message'], $actor->getUserIdentifier(), $input['quote'] ?? true)));
        } catch (UnknownContactRequest) {
            throw new NotFoundHttpException();
        }
    }
}
