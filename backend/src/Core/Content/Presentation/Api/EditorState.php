<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Content\Application\PageEditor;
use App\Core\Content\Presentation\Api\Resource\EditorContent;
use App\Core\Content\Presentation\Api\Resource\EditorContents;
use App\Core\Content\Presentation\Api\Resource\EditorPage;
use App\Core\Content\Presentation\Api\Resource\EditorPageChoices;
use App\Core\Content\Presentation\Api\Resource\EditorPageEditAccess;
use App\Core\Content\Presentation\Api\Resource\EditorPreview;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<EditorPage|EditorContent|EditorContents|EditorPageChoices|EditorPageEditAccess>
 * @implements ProcessorInterface<mixed, EditorPage|EditorPreview> */
final readonly class EditorState implements ProviderInterface, ProcessorInterface
{
    public function __construct(
        private PageEditor $editor,
        private TokenStorageInterface $tokens,
        #[Autowire(service: 'limiter.publication_check')]
        private RateLimiterFactory $budget,
        private AuthorizationCheckerInterface $authorization,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): EditorPage|EditorContent|EditorContents|EditorPageChoices|EditorPageEditAccess
    {
        return match ($operation->getClass()) {
            EditorPageEditAccess::class => $this->editAccess((string) ($uriVariables['id'] ?? '')),
            EditorPageChoices::class    => new EditorPageChoices(...$this->editor->pageChoices(($context['request'] ?? null) instanceof Request ? $context['request']->query->all() : [])),
            EditorContents::class       => new EditorContents(...$this->editor->picker(($context['request'] ?? null) instanceof Request ? $context['request']->query->all() : [])),
            EditorContent::class        => new EditorContent(...$this->editor->content((string) ($uriVariables['id'] ?? ''))),
            default                     => new EditorPage(...$this->editor->page((string) ($uriVariables['id'] ?? ''), ($context['request'] ?? null) instanceof Request ? $context['request']->query->get('copyParent') : null)),
        };
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): EditorPage|EditorPreview
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if (EditorPreview::class === $operation->getClass() && !$this->canPreview()) {
            throw new AccessDeniedException();
        }

        try {
            $limit = $this->budget->create(hash('sha256', (EditorPreview::class === $operation->getClass() ? 'page-preview:' : 'page-save:') . ($this->tokens->getToken()?->getUserIdentifier() ?? '')))->consume();
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if (!$limit->isAccepted()) {
            throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
        }
        $raw = $request->getContent();

        if (\strlen($raw) > 8_388_608) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 32, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || !str_starts_with(ltrim($raw), '{')) {
            throw new BadRequestHttpException();
        }

        $wire = json_decode($raw, false, 32, \JSON_THROW_ON_ERROR);

        foreach (['translations', 'contents', 'sharedIds', 'categoryIds', 'tagIds', 'newTags', 'members'] as $field) {
            if ($wire instanceof \stdClass && property_exists($wire, $field) && !\is_array($wire->$field)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
            }
        }

        foreach ($wire->contents ?? [] as $index => $content) {
            if (!$content instanceof \stdClass) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'contents.' . $index, 'code' => 'invalid']]);
            }
            $blocks = $content->new->blocks ?? $content->blocks ?? null;

            if (null !== $blocks && !\is_array($blocks)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'contents.' . $index . '.blocks', 'code' => 'invalid']]);
            }
        }

        if ('copy' === $request->attributes->get('_page_action')) {
            return new EditorPage(...$this->editor->save(null, $body, (string) $uriVariables['id']));
        }

        return EditorPreview::class === $operation->getClass() ? new EditorPreview($this->editor->preview($body)) : new EditorPage(...$this->editor->save(isset($uriVariables['id']) ? (string) $uriVariables['id'] : null, $body));
    }

    private function canPreview(): bool
    {
        return $this->authorization->isGranted('page.write') || $this->authorization->isGranted('content.write');
    }

    private function editAccess(string $id): EditorPageEditAccess
    {
        $page = $this->editor->page($id);

        return new EditorPageEditAccess(entryId: (string) $page['entryId'], root: (string) $page['root']);
    }
}
