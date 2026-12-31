<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\CustomerAccount\Presentation\Security\StillSignedIn;
use App\Core\Customers\Application\Person\OwnExport;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The own data as a download. The person and the account come from the session, and no query, header or body of the
 * request is read, so nobody exports another person here, also not a colleague. The firewall knows the session as it was
 * before the lock of the customer; the export asks again under it.
 *
 * @implements ProviderInterface<StreamedResponse>
 */
final readonly class CustomerExportState implements ProviderInterface
{
    public function __construct(private OwnExport $export, private StillSignedIn $signedIn, private TokenStorageInterface $tokens)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): StreamedResponse
    {
        $user = $this->tokens->getToken()?->getUser();

        if (!$user instanceof CustomerUser) {
            throw new AccessDeniedException();
        }
        $snapshot = $this->export->of($user->personId, $user->id, $this->signedIn->of($user)) ?? throw new AccessDeniedException();
        $response = new StreamedResponse(fn () => $this->export->stream($user->personId, $user->id, $snapshot->send(...)));
        $response->headers->set('Content-Type', 'application/json');
        $response->headers->set('Content-Disposition', 'attachment; filename="account.json"');
        $response->headers->set('Cache-Control', 'private, no-store');
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('X-Accel-Buffering', 'no');

        return $response;
    }
}
