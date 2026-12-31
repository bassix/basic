<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Contact\Application\ContactTeam;
use App\Core\Contact\Application\ConversationEntry;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Presentation\Api\Resource\ContactActivityPage;
use App\Core\Contact\Presentation\Api\Resource\ContactConversationPage;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<ContactActivityPage|ContactConversationPage> */
final readonly class ContactActivityProvider implements ProviderInterface
{
    public function __construct(private ContactTeam $team, private \Symfony\Bundle\SecurityBundle\Security $security, private ModuleGate $modules)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContactActivityPage|ContactConversationPage
    {
        $request = $context['request'] ?? null;
        $query = $request instanceof Request ? $request->query->all() : [];
        $page = $query['page'] ?? '1';
        $limit = $query['limit'] ?? '20';

        if (!\is_string($page) || 1 !== preg_match('/^[1-9]\d{0,5}$/', $page) || !\is_string($limit) || 1 !== preg_match('/^[1-9]\d{0,2}$/', $limit)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'page', 'code' => 'invalid']]);
        }

        $before = $query['before'] ?? null;
        $entry = \is_string($before) ? ConversationEntry::named($before) : null;

        if (null !== $before && !$entry instanceof ConversationEntry) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'before', 'code' => 'invalid']]);
        }

        try {
            if (ContactConversationPage::class === $operation->getClass()) {
                // Access requests include stored correspondence without restoring the right to reply.
                $correspondence = $this->security->isGranted('contact.reply') || (!$this->modules->isActive(ModuleRegistry::CONTACT) && $this->security->isGranted('contact.delete'));

                return new ContactConversationPage(...$this->team->conversation((string) ($uriVariables['id'] ?? ''), (int) $page, (int) $limit, $correspondence, $entry));
            }
            $result = $this->team->page((string) ($uriVariables['id'] ?? ''), (int) $page, (int) $limit);

            return new ContactActivityPage($result['items'], $result['total'], $result['page'], $result['pages']);
        } catch (UnknownContactRequest) {
            throw new NotFoundHttpException();
        }
    }
}
