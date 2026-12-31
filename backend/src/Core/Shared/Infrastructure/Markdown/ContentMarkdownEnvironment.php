<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use League\CommonMark\Environment\Environment;
use League\CommonMark\Extension\Autolink\AutolinkExtension;
use League\CommonMark\Extension\CommonMark\CommonMarkCoreExtension;
use League\CommonMark\Extension\Strikethrough\StrikethroughExtension;
use League\CommonMark\Extension\Table\TableExtension;
use League\CommonMark\Extension\TaskList\TaskListExtension;

/** Raw editorial HTML is accepted here; the allowlist sanitizer is always the final gate. */
final class ContentMarkdownEnvironment
{
    public static function create(): Environment
    {
        $environment = new Environment(['html_input' => 'allow', 'allow_unsafe_links' => false, 'max_nesting_level' => 25, 'autolink' => ['default_protocol' => 'https']]);
        $environment->addExtension(new CommonMarkCoreExtension());
        $environment->addExtension(new TableExtension());
        $environment->addExtension(new StrikethroughExtension());
        $environment->addExtension(new TaskListExtension());
        $environment->addExtension(new TaskListClassesExtension());
        $environment->addExtension(new AutolinkExtension());
        $environment->addExtension(new ButtonLinkExtension());

        return $environment;
    }
}
