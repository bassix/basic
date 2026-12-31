<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

use App\Core\Content\Domain\BlockField;

/* @deprecated Use App\Core\Content\Domain\BlockField instead. Removed in v4.0. */
class_alias(BlockField::class, __NAMESPACE__ . '\\BlockField');
