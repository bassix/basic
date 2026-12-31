<?php

declare(strict_types=1);

namespace App\Core\Blog\Application\Blocks;

use App\Core\Content\Application\Blocks\BlockType;

/* @deprecated Use App\Core\Content\Application\Blocks\BlockType instead. Removed in v4.0. */
class_alias(BlockType::class, __NAMESPACE__ . '\\BlockType');
