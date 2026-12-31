<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Customers\Application\AddressBook;
use App\Core\Customers\Presentation\Api\Resource\Addresses;
use App\Core\Shared\Application\AccountWriteAdmission;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<Addresses>
 * @implements ProcessorInterface<mixed,JsonResponse|null>
 */
final readonly class AddressState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private AddressBook $book, private AuthorizationCheckerInterface $auth, private AccountWriteAdmission $budget)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): Addresses
    {
        $request = $context['request'] ?? null;
        $id = $uriVariables['id'] ?? null;

        if (null === $id && !$this->auth->isGranted('account.access')) {
            throw new AccessDeniedException();
        }

        return new Addresses(...$this->book->page($id, $request instanceof Request ? $request->query->getInt('page', 1) : 1));
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?JsonResponse
    {
        if (!$this->auth->isGranted('account.access')) {
            throw new AccessDeniedException();
        }
        $this->budget->admit();
        $request = $context['request'] ?? null;

        if (!$request instanceof Request || strlen($request->getContent()) > 8192) {
            throw new HttpException(413);
        }

        if (!str_starts_with(ltrim($request->getContent()), '{')) {
            throw new BadRequestHttpException();
        }
        $change = $operation->getExtraProperties()['change'] ?? throw new \LogicException('Missing address operation.');
        $id = $this->book->write($change, $uriVariables['id'] ?? null, $request->toArray());

        return 'remove' === $change ? null : new JsonResponse(['id' => $id]);
    }
}
