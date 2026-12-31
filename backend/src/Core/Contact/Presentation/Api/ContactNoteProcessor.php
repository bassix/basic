<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Contact\Application\ContactTeam;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Presentation\Api\Resource\ContactNoteResult;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\User\UserInterface;

/** @implements ProcessorInterface<mixed, ContactNoteResult> */
final readonly class ContactNoteProcessor implements ProcessorInterface
{
    public function __construct(private ContactTeam $team, private Security $security)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ContactNoteResult
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $body = $request->getContent();

        if (strlen($body) > 22000) {
            throw new HttpException(413);
        }

        try {
            $input = json_decode($body, true, 4, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($input) || !str_starts_with(ltrim($body), '{') || 2 !== count($input) || !array_key_exists('id', $input) || !array_key_exists('message', $input) || !\is_string($input['id']) || !\is_string($input['message'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $actor = $this->security->getUser();

        if (!$actor instanceof UserInterface) {
            throw new \LogicException('A contact note requires authenticated staff.');
        }

        try {
            return ContactNoteResult::of($this->team->note((string) ($uriVariables['id'] ?? ''), $input['id'], $input['message'], $actor->getUserIdentifier()));
        } catch (UnknownContactRequest) {
            throw new NotFoundHttpException();
        }
    }
}
