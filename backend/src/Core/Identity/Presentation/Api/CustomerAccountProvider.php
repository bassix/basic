<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Identity\Application\CustomerDirectory;
use App\Core\Identity\Application\CustomerMember;
use App\Core\Identity\Application\ExportOwnAccount;
use App\Core\Identity\Application\UnknownAccount;
use App\Core\Identity\Presentation\Api\Resource\CustomerAccount;
use App\Core\Identity\Presentation\Api\Resource\CustomerAccountList;
use App\Core\Identity\Presentation\Api\Resource\StaffAccount;
use App\Core\Shared\Application\ActingStaff;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\StreamedJsonResponse;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<CustomerAccount|CustomerAccountList|StreamedJsonResponse> */
final readonly class CustomerAccountProvider implements ProviderInterface
{
    public function __construct(
        private CustomerDirectory $directory,
        private ExportOwnAccount $export,
        private Security $security,
        private ActingStaff $staff,
        private \App\Core\Shared\Application\CustomerNumbers $numbers,
    ) {
    }

    public function provide(
        Operation $operation,
        array $uriVariables = [],
        array $context = [],
    ): CustomerAccount|CustomerAccountList|StreamedJsonResponse {
        if (!$this->security->isGranted('customers.read') || !$this->security->isGranted('admin.access')) {
            throw new AccessDeniedException();
        }

        try {
            $id = $uriVariables['id'] ?? null;

            if (is_string($id)) {
                $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() : '';

                return str_ends_with($template ?? '', '/export') ? $this->download(strtolower($id), str_starts_with($template, '/admin/legacy-customers/')) : $this->account($this->directory->one($id), true);
            }
            $request = $context['request'] ?? null;
            $page = $this->directory->page($request instanceof Request ? $request->query->all() : []);

            return new CustomerAccountList(
                array_map($this->account(...), $page['items']),
                $page['total'],
                $page['page'],
                $page['pages'],
                $page['size'],
                $page['counts'],
            );
        } catch (UnknownAccount) {
            throw new NotFoundHttpException();
        }
    }

    public function account(CustomerMember $member, bool $number = false): CustomerAccount
    {
        $facts = StaffAccount::of($member->account);

        return new CustomerAccount(
            $facts->id,
            $facts->email,
            $facts->displayName,
            $facts->status,
            $facts->profiles,
            $facts->locale,
            $facts->createdAt,
            $facts->lastLoginAt,
            $member->registered,
            $member->registeredAt?->format(DATE_ATOM),
            $member->confirmedAt?->format(DATE_ATOM),
            $facts->restorationStatus,
            $facts->invitation,
            $member->invitedAt?->format(DATE_ATOM),
            $member->version,
            $member->registrationExpired,
            $facts->reactivationStatus,
            $number ? $this->numbers->legacy($facts->id) : null,
        );
    }

    private function download(string $id, bool $numbered): StreamedJsonResponse
    {
        $actor = $this->security->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $number = [];
        $data = $this->export->forCustomer($actor, $id, $this->directory, function () use ($numbered, $id, &$number): void {
            $this->staff->assertStillMay('customers.read');

            if ($numbered) {
                $number = ['customerNumber' => $this->numbers->legacy($id)];
            }
        });
        $response = new StreamedJsonResponse($number + $data);
        $consume = $response->getCallback() ?? throw new \LogicException('The export needs a stream callback.');
        $response->setCallback(fn () => $this->export->stream($id, $consume, $actor));
        $response->headers->set('Content-Disposition', 'attachment; filename="customer-account.json"');
        $response->headers->set('Cache-Control', 'private, no-store');
        $response->headers->set('X-Content-Type-Options', 'nosniff');

        return $response;
    }
}
