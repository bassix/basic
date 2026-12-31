<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

/**
 * The embed allowlist (R-32-60): a video of a listed provider, as its player address and nothing else. The address is
 * checked on write and again on read; the page frame of the public site must list the same origins in `CSP_FRAME_SRC`
 * (`ORIGINS`), otherwise the browser refuses the frame. No other host, no query, no fragment, no credentials.
 */
final class BlockEmbed
{
    /** The origins a frame of this allowlist needs in `CSP_FRAME_SRC`. */
    public const array ORIGINS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com'];

    private const string PATTERN = '~\Ahttps://(?:www\.youtube-nocookie\.com/embed/[A-Za-z0-9_-]{11}|player\.vimeo\.com/video/[0-9]{1,12})\z~D';

    public static function valid(string $value): bool
    {
        return \strlen($value) <= 200 && 1 === preg_match(self::PATTERN, $value);
    }
}
