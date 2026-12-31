<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\MailMarkdownRenderer;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\MediaLink;

/**
 * The images of a campaign body (R-30-31): `![alt](media:<asset id>)` and nothing else. Any other image address (a remote
 * URL, a `data:` URI, a site path) is refused when the text is saved, and the renderer would drop it anyway; an asset
 * must be a ready image that is released to the public, because a mail is read far from the admin session.
 *
 * A document of the library is linked the same way (#2598): `[label](media:<asset id>)`. It must be released as well,
 * because a mail that is sent cannot be corrected.
 */
final readonly class CampaignImages
{
    public const string REFERENCE = '~!\[([^\]\n]{0,200})\]\(media:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)~iu';

    /**
     * The longest label of a document link, in characters; an escaped character counts once. The editor of the admin
     * area holds the same number.
     */
    public const int LABEL_LIMIT = 500;

    /**
     * A link to a document of the library; the label is the author's and may hold escaped brackets, as the editor
     * writes them (`\[`), a place in the document may stand behind the id (`#page=2`), and a link title in quotes is read
     * and left out. An image reference is not one (`!` in front).
     * Unicode mode: the limits count characters, not bytes.
     */
    public const string DOCUMENT = '~(?<!!)\[((?:\\\\.|[^\]\\\\\n]){0,' . self::LABEL_LIMIT . '})\]\(media:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#(?:[^\s()"]|\([^\s()"]*\))*)?(?:[ \t]+"[^"\n]{0,200}")?\)~iu';

    private const string FOREIGN = '~!\[[^\]]*\]\((?!media:[0-9a-f]{8}-)~i';

    public function __construct(private MediaReferences $media, private MailMarkdownRenderer $markdown)
    {
    }

    /**
     * @param array<string, array{subject: string, preheader: string, body: string}> $content
     *
     * @throws Rejected 422 `image_source` for an address that is not the media library, `image_not_public` for an asset that is missing or not released, `document_not_public` for a linked document that is missing or not released, `media_link_invalid` for a `media:` target that neither expression reads (a label over its limit, another way of writing the link)
     */
    public function assertPublic(array $content): void
    {
        $violations = [];

        foreach ($content as $locale => $version) {
            if (1 === preg_match(self::FOREIGN, $version['body'])) {
                $violations[] = ['field' => 'content.' . $locale . '.body', 'code' => 'image_source'];

                continue;
            }

            $links = self::read($version['body'], $this->markdown);

            if ($links['unread']) {
                $violations[] = ['field' => 'content.' . $locale . '.body', 'code' => 'media_link_invalid'];

                continue;
            }
            $images = array_column($links['images'], 'id');
            $public = $this->media->publicImages($images, $locale);

            foreach ($images as $id) {
                if (!isset($public[$id])) {
                    $violations[] = ['field' => 'content.' . $locale . '.body', 'code' => 'image_not_public'];

                    continue 2;
                }
            }
            $documents = $this->media->publicDocuments($links['documents']);

            foreach ($links['documents'] as $id) {
                if (!isset($documents[$id])) {
                    $violations[] = ['field' => 'content.' . $locale . '.body', 'code' => 'document_not_public'];

                    break;
                }
            }
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }
    }

    /**
     * The one reading of the library links of a body, for the check, the public state and the renderer alike. It reads
     * the text as it is written, before placeholders are replaced, so a limit counts the same characters on every way.
     * The expressions only find candidates; the Markdown parser of the mail says which of them are links or images, so
     * an example inside code stays as written. Images come first, so an image inside a link label does not hide the
     * link. Every token carries a nonce of this reading: author text cannot forge one.
     *
     * `source` is the body with `BXIMG…` where an image is and `bxdoc…` where the target of a document link is; `links`
     * holds what belongs to each target. `unread` says that a `media:` target is left which would be sent without its
     * link or image, and nobody would know.
     *
     * @return array{source: string, nonce: string, images: list<array{alt: string, id: string}>, links: array<string, array{id: string, place: string}>, documents: list<string>, unread: bool}
     */
    public static function read(string $body, MailMarkdownRenderer $markdown): array
    {
        $nonce = bin2hex(random_bytes(8));
        $images = [];
        $source = (string) preg_replace_callback(self::REFERENCE, static function (array $m) use (&$images, $nonce): string {
            $token = 'BXIMG' . $nonce . 'N' . \count($images) . 'BX';
            $images[$token] = ['written' => $m[0], 'alt' => $m[1], 'id' => strtolower($m[2])];

            return $token;
        }, $body);
        $documents = [];
        $source = (string) preg_replace_callback(self::DOCUMENT, static function (array $m) use (&$documents, $nonce): string {
            $word = 'bxdoc' . $nonce . 'n' . \count($documents) . 'x';
            // Only `media:<id>` is exchanged; a place and a title behind it stay until the parser has read them.
            $at = $m[2][1] - $m[0][1] - \strlen('media:');
            $documents[$word] = ['written' => substr($m[0][0], $at, -1), 'id' => strtolower($m[2][0])];

            return substr($m[0][0], 0, $at) . $word . substr($m[0][0], $at + \strlen('media:' . $m[2][0]));
        }, $source, -1, $count, \PREG_OFFSET_CAPTURE);
        $probe = [];

        foreach ($images as $token => $image) {
            $probe[$token] = '![' . $image['alt'] . '](' . $token . ')';
        }
        $targets = $markdown->targets(strtr($source, $probe));
        $unread = array_any($targets, static fn (string $target): bool => 0 === stripos($target, 'media:'));
        $found = [];
        $restore = [];

        foreach ($images as $token => $image) {
            // An image, or one written inside a link address: that keeps its token, which the renderer drops from the tag.
            if (array_any($targets, static fn (string $target): bool => str_contains($target, $token))) {
                $restore[$token] = 'BXIMG' . $nonce . 'N' . \count($found) . 'BX';
                $found[] = ['alt' => $image['alt'], 'id' => $image['id']];
            } else {
                $restore[$token] = $image['written'];
            }
        }
        $links = [];

        foreach ($documents as $word => $document) {
            $target = array_find($targets, static fn (string $target): bool => $target === $word || str_starts_with($target, $word . '#'));
            // What stands behind the word in the source: a place and a title, as written.
            $tail = $word . substr($document['written'], \strlen('media:' . $document['id']));
            $link = null === $target ? null : MediaLink::parse('media:' . $document['id'] . substr($target, \strlen($word)));

            if (null === $link) {
                $unread = $unread || null !== $target;
                $restore[$tail] = $document['written'];
            } else {
                $links[$word] = $link;
                $restore[$tail] = $word;
            }
        }

        $html = $markdown->htmlDocuments($body, self::LABEL_LIMIT);

        return ['source' => strtr($source, $restore), 'nonce' => $nonce, 'images' => $found, 'links' => $links, 'documents' => [...array_column($links, 'id'), ...$html['ids']], 'unread' => $unread || $html['unread']];
    }
}
