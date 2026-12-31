<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Person;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Customers\Application\Person\ConfirmedExport;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ExportCustomer;
use App\Core\Customers\Application\Person\ExportScope;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Shared\Application\ActingStaff;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The data export of a customer, or of one contact person of a company, for staff as a download. The customer's own one is a route of the customer area, which
 * signs customers in.
 *
 * @implements ProviderInterface<StreamedResponse>
 */
final readonly class PersonExportState implements ProviderInterface
{
    public function __construct(
        private ExportCustomer $export,
        private TokenStorageInterface $tokens,
        private AuthorizationCheckerInterface $authorization,
        private ActingStaff $staff,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): StreamedResponse
    {
        $actor = $this->tokens->getToken()?->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $id = $uriVariables['id'] ?? throw new NotFoundHttpException();

        // The action guard already checked; the provider refuses on its own as well.
        if (!\is_string($id) || !$this->authorization->isGranted('customers.read')) {
            throw new AccessDeniedException();
        }
        $customer = new CustomerId(strtolower($id));
        $person = \is_string($uriVariables['personId'] ?? null) ? new PersonId(strtolower($uriVariables['personId'])) : null;
        $confirmed = $this->confirmed($context['request'] ?? null);
        $stillAllowed = fn () => $this->staff->assertStillMay('customers.read');

        try {
            $snapshot = $person instanceof PersonId
                ? $this->export->ofContactPerson($customer, $person, $actor, $stillAllowed, $confirmed)
                : $this->export->ofCustomer($customer, $actor, $stillAllowed, $confirmed, $operation instanceof \ApiPlatform\Metadata\HttpOperation && str_starts_with($operation->getUriTemplate() ?? '', '/admin/customer-records/'));
        } catch (UnknownPerson) {
            throw new NotFoundHttpException();
        }
        $response = new StreamedResponse(fn () => $this->export->stream($customer, $actor, $snapshot->send(...), $person));
        $response->headers->set('Content-Type', 'application/json');
        $response->headers->set('Content-Disposition', 'attachment; filename="' . ($person instanceof PersonId ? 'contact-person' : 'customer') . '.json"');
        $response->headers->set('Cache-Control', 'private, no-store');
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('X-Accel-Buffering', 'no');

        return $response;
    }

    /** What staff have on the screen. Without its version and scope nothing could be checked, so there is no file. */
    private function confirmed(mixed $request): ConfirmedExport
    {
        $query = $request instanceof Request ? $request->query->all() : [];
        $version = filter_var($query['version'] ?? null, \FILTER_VALIDATE_INT, ['options' => ['min_range' => 1], 'flags' => \FILTER_NULL_ON_FAILURE]);
        $scope = \is_string($query['scope'] ?? null) ? ExportScope::tryFrom($query['scope']) : null;

        return \is_int($version) && $scope instanceof ExportScope ? new ConfirmedExport($version, $scope) : throw new BadRequestHttpException();
    }
}
