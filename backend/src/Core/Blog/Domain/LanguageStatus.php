<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

/** The five publication states of one language of a content row (R-32-30). */
enum LanguageStatus: string
{
    case Absent = 'absent';
    case NotPlanned = 'not_planned';
    case Draft = 'draft';
    case Scheduled = 'scheduled';
    case Published = 'published';
}
