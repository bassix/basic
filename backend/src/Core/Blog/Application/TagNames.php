<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use Symfony\Component\String\Slugger\AsciiSlugger;

/** Shared name identity and slug derivation for both tag creation paths. */
final class TagNames
{
    public static function key(string $name): string
    {
        return mb_strtolower(trim((string) preg_replace('/\s+/u', ' ', $name)), 'UTF-8');
    }

    public static function slug(string $name, string $locale): string
    {
        BlogContent::text($name, 100);
        BlogContent::translation($locale, 'tag');
        $slug = new AsciiSlugger($locale)->slug($name)->lower()->toString();

        return '' === $slug ? 'tag' : rtrim(substr($slug, 0, 160), '-');
    }
}
