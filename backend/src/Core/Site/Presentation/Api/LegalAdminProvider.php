<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Site\Application\LegalContent;
use App\Core\Site\Application\ListLegalPlaceholders;
use App\Core\Site\Application\PreviewLegalDocument;
use App\Core\Site\Application\ReadLegalDocuments;
use App\Core\Site\Application\UnknownLegalDocument;
use App\Core\Site\Presentation\Api\Resource\LegalDocumentPage;
use App\Core\Site\Presentation\Api\Resource\LegalDraftPreview;
use App\Core\Site\Presentation\Api\Resource\LegalHistory;
use App\Core\Site\Presentation\Api\Resource\LegalPlaceholderList;
use App\Core\Site\Presentation\Api\Resource\LegalRevisionView;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * `GET` of the legal documents for the admin (SR-07): list, history and one revision, drafts included. The right
 * `legal.read` is checked before this runs; nothing here renders or publishes anything.
 *
 * @implements ProviderInterface<LegalDocumentPage|LegalHistory|LegalRevisionView|LegalDraftPreview|LegalPlaceholderList>
 */
final readonly class LegalAdminProvider implements ProviderInterface
{
    public function __construct(private ReadLegalDocuments $documents, private PreviewLegalDocument $preview, private ListLegalPlaceholders $placeholders, private LegalContent $content)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): LegalDocumentPage|LegalHistory|LegalRevisionView|LegalDraftPreview|LegalPlaceholderList
    {
        return match ($operation->getClass()) {
            LegalDocumentPage::class => new LegalDocumentPage(array_map(
                fn (array $item): array => [
                    ...$item,
                    'published' => null === $item['published'] ? null : new LegalRevisionView(...$item['published']),
                    'draft'     => null === $item['draft'] ? null : new LegalRevisionView(...$item['draft']),
                    'template'  => null === $item['published'] && null === $item['draft']
                        ? ($this->content->find($item['locale'], 'imprint' === $item['kind'] ? 'legal-notice' : $item['kind'])['markdown'] ?? null)
                        : null,
                ],
                $this->documents->overview(),
            )),
            LegalDraftPreview::class    => $this->preview((string) ($uriVariables['id'] ?? '')),
            LegalPlaceholderList::class => $this->placeholders($context),
            LegalHistory::class         => $this->history((string) ($uriVariables['kind'] ?? ''), (string) ($uriVariables['locale'] ?? '')),
            default                     => new LegalRevisionView(...($this->documents->revision((string) ($uriVariables['id'] ?? '')) ?? throw new NotFoundHttpException())),
        };
    }

    private function history(string $kind, string $locale): LegalHistory
    {
        $items = $this->documents->history($kind, $locale) ?? throw new NotFoundHttpException();

        return new LegalHistory($kind, $locale, array_map(static fn (array $revision): LegalRevisionView => new LegalRevisionView(...$revision), $items));
    }

    private function preview(string $id): LegalDraftPreview
    {
        try {
            $page = ($this->preview)($id);
        } catch (UnknownLegalDocument) {
            throw new NotFoundHttpException();
        }

        return null === $page ? throw new NotFoundHttpException() : new LegalDraftPreview(...$page);
    }

    /** @param array<string, mixed> $context */
    private function placeholders(array $context): LegalPlaceholderList
    {
        $request = $context['request'] ?? null;
        $locale = $request instanceof Request ? $request->query->get('locale') : null;
        $locale = \is_string($locale) && \in_array($locale, ReadLegalDocuments::LOCALES, true) ? $locale : 'en';

        return new LegalPlaceholderList($locale, ($this->placeholders)($locale) ?? throw new NotFoundHttpException());
    }
}
