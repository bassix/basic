<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaPublicName;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\SiteBrandReader;

/**
 * What a release would call a medium (#2596), with the languages this site offers. No release makes a name up: a name
 * is stored only when the request carries it, and that is the one its sender was shown. The release from the library,
 * the bulk release and the publish dialog with its schedule show this proposal and send it back. A client that sends
 * no name leaves the medium public under the plain address `1600.webp` and `document.pdf`, which works and says
 * nothing. The release inventory of an upgrade shows nothing one by one, so it gives no name either.
 *
 * A content set is the one sender without a screen: its author wrote the texts for the website, and its loader sends
 * the proposal of the imported file where the set gives no file name of its own.
 */
final readonly class ReleaseName
{
    public function __construct(private SiteBrandReader $site, private SiteLanguages $languages = new SiteLanguages())
    {
    }

    /** The default language of the site, asked once by a caller that names many media. */
    public function locale(): ?string
    {
        return ($this->site)()?->defaultLocale;
    }

    /**
     * The name the library and the publish dialog propose for a release, shown to an editor before it happens.
     *
     * @param array<array-key, mixed> $title
     * @param array<array-key, mixed> $alt
     */
    public function preview(string $kind, array $title, array $alt, ?string $key, ?string $filename, ?string $locale): string
    {
        return MediaPublicName::suggest($kind, $title, $alt, $key, $filename, $locale, $this->languages);
    }
}
