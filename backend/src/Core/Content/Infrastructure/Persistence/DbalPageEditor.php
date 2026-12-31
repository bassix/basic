<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\PageEditor;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\PermissionRoles;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

final readonly class DbalPageEditor implements PageEditor
{
    public function __construct(
        private EditorReads $read,
        private PageCopyNames $copies,
        private EditorWriter $write,
        private ContentModel $model,
        private AuthorizationCheckerInterface $authorization,
        private SiteLanguages $languages,
        private BlockStore $blocks,
        #[Autowire(service: 'app.content.block_validator')]
        private BlockValidator $validator,
        #[Autowire(service: 'app.content.public_blocks')]
        private PublicBlocks $public,
        private ModuleGate $modules,
        private PermissionRoles $permissions,
        private TokenStorageInterface $tokens,
        private PostCommentSettings $commentSettings,
    ) {
    }

    public function page(string $id, ?string $copyParent = null): array
    {
        $this->permit('page.read', 'content.read');
        $this->permitPageRead($id);

        $page = $this->read->page($id);

        if (null !== $copyParent && 'page' === $page['type'] && false === $page['trashed']) {
            $this->permit('page.write');

            foreach ($page['translations'] as $index => $row) {
                if ($this->languages->allows($row['locale'])) {
                    $page['translations'][$index]['copyPath'] = $this->copies->proposal($row['locale'], $row['title'], 'top' === $copyParent ? null : $copyParent)['path'];
                }
            }
        }

        return $page;
    }

    public function content(string $id): array
    {
        $this->permit('content.read');

        $content = $this->read->content($id);

        if (!$this->authorization->isGranted('page.read')) {
            $content['usedOn'] = [];
        }

        return $content;
    }

    public function picker(array $query): array
    {
        $this->model->requireV4();
        $account = $this->tokens->getToken()?->getUserIdentifier();
        $actions = null === $account ? [] : $this->permissions->forAccount($account);

        if (!in_array('content.read', $actions, true)) {
            throw new AccessDeniedException();
        }

        if ('trash' === ($query['status'] ?? null) && !in_array('content.delete', $actions, true)) {
            throw new AccessDeniedException();
        }
        $picker = $this->read->picker($query);

        if (!in_array('content.delete', $actions, true)) {
            $picker['trashTotal'] = 0;
        }

        if (!in_array('page.read', $actions, true)) {
            foreach ($picker['items'] as &$content) {
                $content['usedOn'] = [];
            }
            unset($content);
        }

        return $picker;
    }

    public function save(?string $id, array $body, ?string $copyOf = null): array
    {
        $this->permit('page.write', 'page.read', 'content.read');

        if (null !== $id) {
            $this->permitPageRead($id);
        }

        if (null !== $copyOf) {
            $this->permitPageRead($copyOf);
        }
        $this->read->usageLocales();

        return $this->write->save($id, $body, $copyOf);
    }

    public function preview(array $body): array
    {
        $this->permit('content.read');

        if (!$this->authorization->isGranted('page.write') && !$this->authorization->isGranted('content.write')) {
            throw new AccessDeniedException();
        }
        EditorInput::members($body, ['locale', 'contents']);
        $locale = EditorInput::text($body['locale'] ?? null, 'locale', 5, true);
        $rows = $body['contents'] ?? null;

        if (!$this->languages->allows($locale) || !\is_array($rows) || !array_is_list($rows) || \count($rows) > 20) {
            EditorInput::fail('contents', 'invalid');
        }
        $result = [];

        foreach ($rows as $index => $row) {
            if (!\is_array($row)) {
                EditorInput::fail('contents.' . $index, 'invalid');
            }

            if (array_key_exists('contentId', $row)) {
                EditorInput::members($row, ['contentId'], 'contents.' . $index . '.');
                $id = EditorInput::id($row['contentId'], 'contents.' . $index . '.contentId');
                $content = $this->read->content($id);
                $blocks = true === $content['trashed'] ? [] : $this->blocks->find($id);
            } else {
                EditorInput::members($row, ['blocks'], 'contents.' . $index . '.');
                $raw = $row['blocks'] ?? null;

                if (\is_array($raw)) {
                    $raw = array_map(static function (mixed $block): mixed {
                        if (\is_array($block)) {
                            unset($block['id']);
                        }

                        return $block;
                    }, $raw);
                }

                try {
                    $blocks = $this->validator->validate(Uuid::v7()->toRfc4122(), 'page', $raw);
                } catch (Rejected $error) {
                    throw new Rejected($error->reason, previous: $error, violations: array_map(static fn (array $violation): array => [...$violation, 'field' => 'contents.' . $index . '.' . ($violation['field'] ?? 'blocks')], $error->violations));
                }
            }
            $result[] = ['blocks' => $this->public->project($blocks, $locale, preview: true)];
        }

        return $result;
    }

    public function choices(): array
    {
        $this->permit('page.read');

        return $this->read->choices();
    }

    public function pageChoices(array $query): array
    {
        $this->permit('page.read');

        return [
            ...$this->read->pageChoices($query),
            'pageTypes'           => $this->modules->isActive(ModuleRegistry::BLOG) ? ['page', 'post', 'listing'] : ['page'],
            'commentsDefaultOpen' => $this->commentSettings->defaultOpen(),
        ];
    }

    private function permitPageRead(string $id): void
    {
        if (!$this->authorization->isGranted('page.read', strtolower($id))) {
            throw new AccessDeniedException();
        }
    }

    private function permit(string ...$actions): void
    {
        $this->model->requireV4();

        foreach ($actions as $action) {
            if (!$this->authorization->isGranted($action)) {
                throw new AccessDeniedException();
            }
        }
    }
}
