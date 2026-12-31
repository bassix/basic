<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

/** The allowed state changes of a language (R-32-33) and the action each one needs (R-32-63). Everything else is refused. */
final class LanguageTransitions
{
    public const string WRITE = 'blog.write';
    public const string PUBLISH = 'content.publish';
    public const string MANAGE = 'content.language.manage';

    private const array ALLOWED = [
        'absent'      => ['draft', 'not_planned'],
        'not_planned' => ['draft', 'absent'],
        'draft'       => ['scheduled', 'published', 'not_planned'],
        'scheduled'   => ['draft', 'published'],
        'published'   => ['draft', 'published'],
    ];

    public static function allowed(LanguageStatus $from, LanguageStatus $to): bool
    {
        return \in_array($to->value, self::ALLOWED[$from->value], true);
    }

    /** The action beyond the route's `blog.write`: publication effects need `content.publish`, the decision that a language is not planned `content.language.manage`. */
    public static function action(LanguageStatus $from, LanguageStatus $to): string
    {
        return match (true) {
            \in_array($to, [LanguageStatus::Published, LanguageStatus::Scheduled], true), \in_array($from, [LanguageStatus::Published, LanguageStatus::Scheduled], true) => self::PUBLISH,
            \in_array($to, [LanguageStatus::NotPlanned, LanguageStatus::Absent], true)                                                                                   => self::MANAGE,
            default                                                                                                                                                      => self::WRITE,
        };
    }
}
