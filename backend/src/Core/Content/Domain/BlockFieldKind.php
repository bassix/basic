<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

/** The closed vocabulary of block fields (R-32-01, R-32-04): a build-out composes its types from these and invents no other kind. */
enum BlockFieldKind: string
{
    /** One line of plain text; shown escaped, never as markup. */
    case Plain = 'plain';

    /** Markdown, rendered and sanitised by the Markdown pipeline of the blog (R-95-71). */
    case Markdown = 'markdown';

    /** A site path (`/path`) or an `https://` address (R-32-61). */
    case Link = 'link';

    /** The id of a public, ready image of the media library (R-32-62). */
    case Media = 'media';

    /** The key of a released document of the media library (`config/project/media-keys.yaml`). */
    case Document = 'document';

    /** The id of a managed Page of the Pages structure; public output is its address and name in the language of the visitor. */
    case Page = 'page';

    /** The address of a video of an allowlisted provider (`BlockEmbed`): the only way a third-party frame reaches a page (R-32-60). */
    case Embed = 'embed';

    /** One value of a closed list. */
    case Choice = 'choice';

    /** A bounded list of flat records (no nesting): chips, tiles, cards. */
    case Items = 'items';
}
