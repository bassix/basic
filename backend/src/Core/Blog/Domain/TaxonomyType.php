<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

enum TaxonomyType: string
{
    case Category = 'category';
    case Tag = 'tag';
}
