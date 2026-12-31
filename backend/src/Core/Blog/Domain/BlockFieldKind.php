<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

use App\Core\Content\Domain\BlockFieldKind;

/* @deprecated Use App\Core\Content\Domain\BlockFieldKind instead. Removed in v4.0. */
class_alias(BlockFieldKind::class, __NAMESPACE__ . '\\BlockFieldKind');
