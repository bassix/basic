<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Markdown;

use App\Core\Shared\Domain\MediaLink;
use App\Core\Shared\Infrastructure\Markdown\ContentMarkdownEnvironment;
use App\Core\Shared\Infrastructure\Markdown\HtmlDocumentLinks;
use App\Core\Shared\Infrastructure\Markdown\InlineContactMasker;
use League\CommonMark\Environment\Environment;
use League\CommonMark\Extension\CommonMark\Node\Block\FencedCode;
use League\CommonMark\Extension\CommonMark\Node\Block\IndentedCode;
use League\CommonMark\Extension\CommonMark\Node\Inline\Code;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Node\Block\Document;
use League\CommonMark\Node\NodeWalkerEvent;
use League\CommonMark\Parser\MarkdownParser;
use Symfony\Component\Uid\Uuid;

/**
 * @phpstan-type BodyImage array{
 *     id: string,
 *     align: string,
 *     darkId?: string,
 *     alt?: string,
 *     caption?: string,
 *     link?: string,
 * }
 * @phpstan-type BodyBlock array{gallery: bool, lightbox: bool, items: list<BodyImage>}
 */
final readonly class BodyMediaBlocks
{
    private const string SOURCE = 'bx_source';

    public function environment(): Environment
    {
        return ContentMarkdownEnvironment::create();
    }

    public function document(string $markdown): Document
    {
        $document = new MarkdownParser($this->environment())->parse(InlineContactMasker::neutralize($markdown));
        // What the author wrote, for the one rule about targets that only the source can answer.
        $document->data->set(self::SOURCE, $markdown);

        return $document;
    }

    /** @return list<string> */
    public function ids(Document $document): array
    {
        $ids = [];
        $walker = $document->walker();

        while (($event = $walker->next()) instanceof NodeWalkerEvent) {
            $node = $event->getNode();

            if ($event->isEntering() && $node instanceof FencedCode && null !== $block = $this->block($node)) {
                foreach ($block['items'] as $image) {
                    $ids[$image['id']] = true;

                    if (isset($image['darkId'])) {
                        $ids[$image['darkId']] = true;
                    }
                }
            }
        }

        return array_keys($ids);
    }

    /** @return array{targets: list<string>, code: string} see {@see \App\Core\Content\Application\Blocks\BlockMarkdown::linksAndCode()} */
    public function linksAndCode(Document $document): array
    {
        $targets = HtmlDocumentLinks::targets($document);
        $code = '';

        foreach ($document->iterator() as $node) {
            if ($node instanceof Link) {
                $targets[] = $node->getUrl();
            } elseif ($node instanceof Code || $node instanceof FencedCode || $node instanceof IndentedCode) {
                $code .= $node->getLiteral() . "\n";
            }
        }

        foreach ($document->getReferenceMap() as $reference) {
            $targets[] = $reference->getDestination();
        }

        return ['targets' => $targets, 'code' => $code];
    }

    /**
     * The ids of the documents the text links, in lower case.
     *
     * @return list<string>
     */
    public function documentIds(Document $document): array
    {
        $ids = array_values(array_filter(array_map(strval(...), array_keys($this->mediaLinks($document))), static fn (string $id): bool => '' !== $id));

        return array_values(array_unique([...$ids, ...HtmlDocumentLinks::read($document, (string) $document->data->get(self::SOURCE))['ids']]));
    }

    /**
     * Points every link by id at the address of its document, with the place in it that the author wrote behind the id. A link whose document is not public (withdrawn, trashed,
     * unknown, an image, or a target that is no id at all) loses the link and keeps its words: a visitor never meets a
     * dead link, and `media:` never reaches a page as an address.
     *
     * @param array<string, string> $addresses public address by lower case id
     */
    public function linkDocuments(Document $document, array $addresses): void
    {
        HtmlDocumentLinks::resolve($document, $addresses);

        foreach ($this->mediaLinks($document) as $id => $links) {
            foreach ($links as $link) {
                if (isset($addresses[$id])) {
                    $link->setUrl($addresses[$id] . (MediaLink::parse($link->getUrl())['place'] ?? ''));

                    continue;
                }

                foreach ($link->children() as $child) {
                    $link->insertBefore($child);
                }
                $link->detach();
            }
        }
    }

    /** Invalid/ordinary code remains code; neither rendering nor usage detection interprets it as an image.
     * @return ?BodyBlock */
    public function block(FencedCode $node): ?array
    {
        $kind = $node->getInfo();

        if (!\in_array($kind, ['bx-image', 'bx-gallery'], true)) {
            return null;
        }

        try {
            $data = json_decode($node->getLiteral(), true, 16, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return null;
        }

        if ('bx-image' === $kind) {
            $image = $this->image($data);

            return null === $image ? null : ['gallery' => false, 'lightbox' => false, 'items' => [$image]];
        }

        // `lightbox` is the opt-in of the image viewer (issue 1254); unset or false keeps the markup of a plain gallery.
        if (!\is_array($data) || [] !== array_diff(array_keys($data), ['items', 'lightbox']) || !\is_bool($data['lightbox'] ?? false) || !\is_array($data['items'] ?? null) || !array_is_list($data['items']) || [] === $data['items'] || \count($data['items']) > 20) {
            return null;
        }
        $items = [];

        foreach ($data['items'] as $row) {
            $image = $this->image($row);

            if (null === $image || 'full' !== $image['align']) {
                return null;
            }
            $items[] = $image;
        }

        return ['gallery' => true, 'lightbox' => $data['lightbox'] ?? false, 'items' => $items];
    }

    /** @return array<string, list<Link>> the links with a `media:` target by lower case id; '' holds those without a valid id, or whose target is not written literally in the source */
    private function mediaLinks(Document $document): array
    {
        $links = [];
        $source = (string) $document->data->get(self::SOURCE);

        // Collected first: the tree is changed afterwards, never while it is walked.
        foreach ($document->iterator() as $node) {
            if ($node instanceof Link && 0 === stripos($node->getUrl(), 'media:')) {
                $id = MediaLink::parse($node->getUrl())['id'] ?? '';
                $links['' !== $id && MediaLink::standsIn($source, $id) ? $id : ''][] = $node;
            }
        }

        return $links;
    }

    /** @return ?BodyImage */
    private function image(mixed $row): ?array
    {
        if (!\is_array($row)
            || [] !== array_diff(array_keys($row), ['id', 'darkId', 'alt', 'caption', 'align', 'link'])
            || !\is_string($row['id'] ?? null)
            || !Uuid::isValid($row['id'])) {
            return null;
        }
        $image = ['id' => strtolower($row['id']), 'align' => $row['align'] ?? 'full'];

        if (\array_key_exists('darkId', $row)) {
            if (!\is_string($row['darkId']) || !Uuid::isValid($row['darkId'])) {
                return null;
            }
            $image['darkId'] = strtolower($row['darkId']);
        }

        if (!\in_array($image['align'], ['full', 'left', 'right'], true)) {
            return null;
        }

        foreach (['alt' => 1000, 'caption' => 2000, 'link' => 2048] as $field => $limit) {
            if (\array_key_exists($field, $row)) {
                if (!\is_string($row[$field]) || !mb_check_encoding($row[$field], 'UTF-8') || mb_strlen($row[$field]) > $limit || 1 === preg_match('/[\x00-\x1f\x7f]/', $row[$field])) {
                    return null;
                }
                $image[$field] = $row[$field];
            }
        }

        if (isset($image['link']) && '' !== $image['link'] && (false === filter_var($image['link'], \FILTER_VALIDATE_URL) || 'https' !== parse_url($image['link'], \PHP_URL_SCHEME) || 1 === preg_match('/[\x00-\x20\x7f]/', $image['link']))) {
            return null;
        }

        return $image;
    }
}
