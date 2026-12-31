<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Person;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\PersonMentions;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Customers\Presentation\Api\Resource\Person\ContactPersonMentions;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<ContactPersonMentions> */
final readonly class PersonMentionsState implements ProviderInterface
{
    public function __construct(private PersonMentions $mentions, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContactPersonMentions
    {
        if (!$this->authorization->isGranted('customers.write') || !$this->authorization->isGranted('admin.access')) {
            throw new AccessDeniedException();
        }
        [$id, $personId] = [$uriVariables['id'] ?? null, $uriVariables['personId'] ?? null];

        if (!\is_string($id) || !\is_string($personId)) {
            throw new NotFoundHttpException();
        }

        try {
            ['items' => $items, 'free' => $free, 'leftOut' => $leftOut, 'version' => $version] = $this->mentions->of(new CustomerId(strtolower($id)), new PersonId(strtolower($personId)));
        } catch (UnknownPerson) {
            throw new NotFoundHttpException();
        }

        return new ContactPersonMentions($items, $free, $leftOut, $version);
    }
}
