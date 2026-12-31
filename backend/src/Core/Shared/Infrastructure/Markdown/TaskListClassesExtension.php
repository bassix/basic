<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use League\CommonMark\Environment\EnvironmentBuilderInterface;
use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\Node\Block\ListBlock;
use League\CommonMark\Extension\CommonMark\Node\Block\ListItem;
use League\CommonMark\Extension\ExtensionInterface;
use League\CommonMark\Extension\TaskList\TaskListItemMarker;
use League\CommonMark\Node\Node;

/** CommonMark emits disabled checkboxes; these fixed classes identify their list containers. */
final class TaskListClassesExtension implements ExtensionInterface
{
    public function register(EnvironmentBuilderInterface $environment): void
    {
        $environment->addEventListener(DocumentParsedEvent::class, static function (DocumentParsedEvent $event): void {
            foreach ($event->getDocument()->iterator() as $node) {
                if (!$node instanceof TaskListItemMarker) {
                    continue;
                }

                $item = $node->parent();

                while ($item instanceof Node && !$item instanceof ListItem) {
                    $item = $item->parent();
                }

                if ($item instanceof ListItem) {
                    $item->data->set('attributes/class', 'task-list-item');
                    $list = $item->parent();

                    if ($list instanceof ListBlock && ListBlock::TYPE_BULLET === $list->getListData()->type) {
                        $list->data->set('attributes/class', 'contains-task-list');
                    }
                }
            }
        });
    }
}
