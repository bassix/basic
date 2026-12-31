<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Content\Application\Blocks\BlockMarkdown;

/** Blog-only Markdown: public rendering and deletion checks recognize exactly the same media blocks. */
interface BlogBody extends BlockMarkdown
{
}
